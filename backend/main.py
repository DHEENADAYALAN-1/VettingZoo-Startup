from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.middleware.cors import CORSMiddleware
import os
import re
import time
import tempfile
from typing import Literal
from dotenv import load_dotenv
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
import google.generativeai as genai
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity


from resume_parser import extract_text_from_pdf
from skill_extractor import extract_skills, SKILLS, _normalize, _contains
import candidate_ai

app = FastAPI(title="Vetting Zoo Backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
load_dotenv()
MAX_FILE_MB = 10


async def read_resume_text(resume: UploadFile) -> str:
    """Read an uploaded PDF and return its text. The file is never kept on the server."""
    name = resume.filename or "resume.pdf"
    if not name.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail=f"{name}: only PDF resumes are supported.")

    content = await resume.read()
    if len(content) > MAX_FILE_MB * 1024 * 1024:
        raise HTTPException(status_code=400, detail=f"{name}: file is larger than {MAX_FILE_MB} MB.")

    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".pdf")
    try:
        tmp.write(content)
        tmp.close()
        text = extract_text_from_pdf(tmp.name)
    finally:
        try:
            os.remove(tmp.name)
        except OSError:
            pass

    if not text.strip():
        raise HTTPException(
            status_code=400,
            detail=f"{name}: could not read any text. Please upload a text-based PDF, not a scanned image.",
        )
    return text



GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")
if GEMINI_API_KEY:
    genai.configure(api_key=GEMINI_API_KEY)

GEMINI_MODELS = [m for m in [os.getenv("GEMINI_MODEL"), "gemini-flash-lite-latest", "gemini-3.5-flash-lite", "gemini-flash-latest"] if m]
_working_model = None


_cooldown_until = 0.0
CALL_OPTIONS = {"timeout": 8, "retry": None}  # never let one Gemini call hang the request


def discover_models():
    """Ask Google which models this key can use for text generation (flash models first)."""
    try:
        names = [m.name.replace("models/", "") for m in genai.list_models(request_options=CALL_OPTIONS)
                 if "generateContent" in m.supported_generation_methods]
    except Exception:
        return []
    skip = ("preview", "exp", "image", "tts", "live", "audio", "thinking", "embedding", "vision")
    flash = [n for n in names if "flash" in n and not any(w in n for w in skip)]
    return flash or names


def call_gemini(prompt: str, errors: dict = None, budget: float = 15.0,
                json_mode: bool = False) -> str:
    """Try models within a strict time budget. After a total failure, skip Gemini for 5 minutes
    so analyses stay fast instead of waiting on a broken AI call every time."""
    global _working_model, _cooldown_until
    if not GEMINI_API_KEY:
        raise RuntimeError("GEMINI_API_KEY is not set")
    diagnostic = errors is not None
    if not diagnostic and time.time() < _cooldown_until:
        raise RuntimeError("Gemini is cooling down after recent failures")
    errors = errors if errors is not None else {}
    deadline = time.time() + (budget if not diagnostic else 30.0)
    tried = []
    fatal = False
    rate_limited = False
    # structured answers are longer, so they get more time than a short summary
    options = {**CALL_OPTIONS, "timeout": 15} if json_mode else CALL_OPTIONS
    config = {"response_mime_type": "application/json", "temperature": 0} if json_mode else None

    def attempt(name):
        nonlocal fatal, rate_limited
        global _working_model
        if name in tried or fatal or time.time() > deadline:
            return None
        tried.append(name)
        try:
            text = genai.GenerativeModel(name).generate_content(
                prompt, generation_config=config, request_options=options).text
            _working_model = name
            return text
        except Exception as e:
            msg = str(e)
            errors[name] = msg[:160]
            if any(k in msg for k in ("403", "429", "API key", "quota", "PERMISSION")):
                fatal = True  # a key or quota problem will fail on every model
                rate_limited = "429" in msg
            return None

    for name in ([_working_model] if _working_model else []) + GEMINI_MODELS:
        text = attempt(name)
        if text:
            return text
    if not fatal:
        for name in discover_models()[:6]:
            text = attempt(name)
            if text:
                return text
    _cooldown_until = time.time() + (60 if rate_limited else 300)
    raise RuntimeError("No Gemini model answered")


@app.get("/ai-check")
def ai_check():
    """Open /ai-check in a browser to see whether Gemini works, and why not if it does not."""
    if not GEMINI_API_KEY:
        return {"configured": False, "ok": False, "error": "GEMINI_API_KEY is not set"}
    errors = {}
    try:
        call_gemini("Reply with the single word OK.", errors)
        return {"configured": True, "ok": True, "model": _working_model}
    except Exception as e:
        return {"configured": True, "ok": False, "error": str(e), "errors_by_model": errors,
                "models_your_key_can_use": discover_models()[:12]}


@app.get("/")
def home():
    return {"message": "Vetting Zoo AI Backend is running"}


def calculate_semantic_score(resume_text: str, job_description: str):
    try:
        vectors = TfidfVectorizer(stop_words="english").fit_transform(
            [resume_text, job_description]
        )
        similarity = cosine_similarity(vectors[0], vectors[1])[0][0]
        return round(float(similarity) * 100, 2)
    except Exception as e:
        print("SEMANTIC ERROR:", e)
        return 0.0


def find_evidence(text: str, skills, per_skill: int = 2):
    """For each skill, return up to 2 resume lines that show it (prefers descriptive lines)."""
    lines = [re.sub(r"\s+", " ", l).strip(" -\u2022\u2013\u2014\t") for l in text.splitlines()]
    lines = [l for l in lines if len(l) > 3]
    evidence = {}
    for skill in skills:
        terms = [skill, *SKILLS.get(skill, [])]
        hits = [l for l in lines if any(_contains(_normalize(l), t) for t in terms)]
        hits.sort(key=lambda l: len(l) < 60)  # long, descriptive lines first
        if hits:
            evidence[skill] = [h[:220] for h in hits[:per_skill]]
    return evidence


def generate_candidate_summary(resume_skills, matched=None, missing=None):
    matched = matched or []
    missing = missing or []
    parts = []
    total = len(matched) + len(missing)

    if total:
        line = f"Covers {len(matched)} of the {total} skills the role asks for"
        line += f", including {', '.join(matched[:4])}." if matched else "."
        parts.append(line)
        parts.append(f"Not found on the resume: {', '.join(missing[:4])}." if missing else "No required skills are missing.")

    domain = []
    if "machine learning" in resume_skills or "nlp" in resume_skills:
        domain.append("Shows AI and machine learning exposure.")
    if "docker" in resume_skills or "aws" in resume_skills:
        domain.append("Familiar with cloud and deployment tools.")
    if "react" in resume_skills or "javascript" in resume_skills:
        domain.append("Can work on modern frontends.")
    if "sql" in resume_skills or "postgresql" in resume_skills:
        domain.append("Has database and querying skills.")
    parts.extend(domain[:2])

    if not parts:
        parts.append("Candidate has foundational technical exposure with growth potential.")
    return " ".join(parts)


def generate_ai_recruiter_insights(resume_text, job_description, matched_skills, missing_skills):
    if not GEMINI_API_KEY:
        return "AI recruiter insights temporarily unavailable. Basic ATS analysis is still available."
    try:
        prompt = f"""
You are an expert AI recruiter.

Analyze this candidate professionally.

Resume:
{resume_text[:4000]}

Job Description:
{job_description[:2000]}

Matched Skills:
{matched_skills}

Missing Skills:
{missing_skills}

Generate a concise recruiter-friendly candidate summary only.
Avoid markdown formatting.
"""

        return call_gemini(prompt)

    except Exception as e:
        print("GEMINI ERROR:", e)
        return "AI recruiter insights temporarily unavailable. Basic ATS analysis is still available."


def calculate_match(resume_text: str, job_description: str):
    original_text = resume_text
    resume_text = resume_text.lower()
    job_description = job_description.lower()

    resume_skills = extract_skills(resume_text)
    job_skills = extract_skills(job_description)

    matched_skills = sorted(list(set(resume_skills).intersection(set(job_skills))))
    missing_skills = sorted(list(set(job_skills) - set(resume_skills)))

    keyword_score = round((len(matched_skills) / len(job_skills)) * 100, 2) if job_skills else 0
    semantic_score = calculate_semantic_score(resume_text, job_description)

    final_score = round((keyword_score * 0.6) + (semantic_score * 0.4), 2)

    if final_score >= 80:
        insight = "Excellent alignment between candidate profile and job requirements."
        recommendation = "Highly Recommended"
        strengths = [
            "Strong technical alignment",
            "High semantic relevance to job role",
            "Good overall skill coverage",
        ]
        concerns = ["Verify practical project depth during interview"]

    elif final_score >= 60:
        insight = "Good candidate fit with moderate alignment across required skills."
        recommendation = "Recommended"
        strengths = [
            "Relevant technical background",
            "Partial alignment with hiring requirements",
        ]
        concerns = [
            "Some required skills are missing",
            "Needs deeper technical evaluation",
        ]

    elif final_score >= 40:
        insight = "Moderate profile match. Candidate may fit junior or trainable roles."
        recommendation = "Needs Review"
        strengths = ["Shows foundational technical understanding"]
        concerns = [
            "Multiple required skills missing",
            "Limited semantic similarity to target role",
        ]

    else:
        insight = "Low alignment with current job requirements."
        recommendation = "Not Recommended"
        strengths = ["Basic technical exposure detected"]
        concerns = [
            "Insufficient alignment with target position",
            "Significant skill gaps identified",
        ]

    summary_text = generate_ai_recruiter_insights(
        resume_text,
        job_description,
        matched_skills,
        missing_skills,
    )

    ai_source = "gemini"
    if "temporarily unavailable" in summary_text:
        ai_source = "rules"
        summary_text = generate_candidate_summary(resume_skills, matched_skills, missing_skills)

    interview_questions = [
        "Can you explain one project where you used your strongest technical skill?",
        "How would you improve this project for production-level deployment?",
        "What challenges did you face while working with databases or APIs?",
    ]

    for skill in matched_skills[:3]:
        interview_questions.append(
            f"Can you explain your practical experience with {skill}?"
        )

    for skill in missing_skills[:2]:
        interview_questions.append(
            f"This role requires {skill}. How would you learn or handle this requirement?"
        )

    return {
        "score": final_score,
        "keyword_score": keyword_score,
        "semantic_score": semantic_score,
        "matched_skills": matched_skills,
        "missing_skills": missing_skills,
        "resume_skills": resume_skills,
        "job_skills": job_skills,
        "ai_insight": insight,
        "recommendation": recommendation,
        "candidate_summary": summary_text,
        "strengths": strengths,
        "concerns": concerns,
        "interview_questions": interview_questions,
        "evidence": find_evidence(original_text, matched_skills),
        "ai_source": ai_source,
    }


@app.post("/analyze")
async def analyze_resume(
    resume: UploadFile = File(...),
    job_description: str = Form(...)
):
    if not job_description.strip():
        raise HTTPException(status_code=400, detail="Please paste a job description.")

    resume_text = await read_resume_text(resume)
    try:
        result = calculate_match(resume_text, job_description)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Analysis failed: {str(e)[:120]}")

    return {
        "filename": resume.filename,
        **result
    }


@app.post("/analyze-multiple")
async def analyze_multiple_resumes(
    resumes: list[UploadFile] = File(...),
    job_description: str = Form(...)
):
    if not job_description.strip():
        raise HTTPException(status_code=400, detail="Please paste a job description.")

    all_results = []
    skipped = []

    for resume in resumes:
        try:
            resume_text = await read_resume_text(resume)
        except HTTPException as e:
            skipped.append(e.detail)
            continue

        try:
            result = calculate_match(resume_text, job_description)
        except Exception as e:
            skipped.append(f"{resume.filename}: analysis failed ({str(e)[:80]})")
            continue
        all_results.append({
            "filename": resume.filename,
            **result
        })

    if not all_results:
        raise HTTPException(
            status_code=400,
            detail="No readable PDF resumes. " + " ".join(skipped),
        )

    ranked_results = sorted(all_results, key=lambda x: x["score"], reverse=True)

    return {
        "total_candidates": len(ranked_results),
        "rankings": ranked_results,
        "skipped": skipped,
    }


# ---------- candidate profiles, matching and screening ----------
# These endpoints store nothing. The website saves profiles in the recruiter's own account.

def ask_ai(prompt: str) -> str:
    return call_gemini(prompt, budget=40.0, json_mode=True)


class Requirement(BaseModel):
    text: str = Field(min_length=1, max_length=200)
    must_have: bool = True


class JobInput(BaseModel):
    job_description: str = Field(min_length=1, max_length=20000)


class MatchInput(BaseModel):
    profile: dict
    resume_text: str = Field(min_length=1, max_length=100000)
    requirements: list[Requirement] = Field(min_length=1, max_length=20)


class Check(BaseModel):
    requirement: str = Field(max_length=200)
    must_have: bool
    status: Literal["met", "partial", "missing"]
    quote: str = Field("", max_length=300)
    note: str = Field("", max_length=300)


class MatchResult(BaseModel):
    score: int = Field(ge=0, le=100)
    checks: list[Check] = Field(min_length=1, max_length=20)
    source: Literal["gemini", "rules"]


class ScreenRules(BaseModel):
    min_score: int = Field(60, ge=0, le=100)
    min_years: float = Field(0, ge=0, le=40)
    require_must_haves: bool = True


class ScreenInput(BaseModel):
    match: MatchResult
    years_experience: float | None = None
    job_title: str = Field("", max_length=200)
    rules: ScreenRules = ScreenRules()


@app.post("/parse-resume")
async def parse_resume(resume: UploadFile = File(...)):
    """Turn one PDF resume into a candidate profile."""
    text = await read_resume_text(resume)
    profile = await run_in_threadpool(candidate_ai.parse_profile, text, ask_ai)
    return {"filename": resume.filename, "profile": profile, "resume_text": text[:100000]}


@app.post("/job-requirements")
def job_requirements(body: JobInput):
    """Break a job description into a checklist the recruiter can edit."""
    if not body.job_description.strip():
        raise HTTPException(status_code=400, detail="Please paste a job description.")
    return candidate_ai.read_job(body.job_description, ask_ai)


@app.post("/match-candidate")
def match_candidate(body: MatchInput):
    """Check one candidate against the checklist, with proof from the resume for each point."""
    return candidate_ai.match_candidate(
        body.profile, body.resume_text, [r.model_dump() for r in body.requirements], ask_ai)


@app.post("/screen-candidate")
def screen_candidate(body: ScreenInput):
    """Suggest a first-round result from the recruiter's own rules, plus questions to ask."""
    match = body.match.model_dump()
    decision, reasons = candidate_ai.screen_decision(match, body.years_experience, body.rules.model_dump())
    questions, source = candidate_ai.screening_questions(match, body.job_title, ask_ai)
    return {"decision": decision, "reasons": reasons, "questions": questions, "source": source}
