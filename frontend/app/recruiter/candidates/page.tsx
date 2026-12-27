"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Eye, EyeOff, Plus, UploadCloud, X } from "lucide-react";
import { supabase } from "@/lib/supabaseClient";
import {
  deleteCandidate, eachOf, errorText, insertCandidate, loadCandidates, matchCandidate, parseResume, readJob,
  screenCandidate, updateCandidate,
  type Candidate, type Decision, type Job, type Match, type Requirement, type Rules, type Screening,
} from "@/lib/candidates";
import ProfileCard from "./ProfileCard";
import ResultCard from "./ResultCard";

const STEPS = [["profiles", "1. Profiles"], ["match", "2. Match to a job"], ["screen", "3. Screen"]] as const;
type Step = (typeof STEPS)[number][0];
type ById<T> = Record<string, T>;

const PANEL = "h-fit rounded-3xl border border-white/10 bg-white/[0.04] p-6";
const PRIMARY = "w-full rounded-full bg-white px-6 py-3.5 font-bold text-black transition hover:bg-sky-200 disabled:opacity-40";
const FIELD = "rounded-xl border border-white/15 bg-black/30 px-3 py-2 text-white outline-none focus:border-sky-300";

export default function CandidatesPage() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false); // true when profiles are kept in the recruiter's account
  const [step, setStep] = useState<Step>("profiles");
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [blind, setBlind] = useState(false);
  const [busy, setBusy] = useState("");
  const [errors, setErrors] = useState<string[]>([]);

  const [jobText, setJobText] = useState("");
  const [job, setJob] = useState<Job | null>(null);
  const [matches, setMatches] = useState<ById<Match>>({});
  const [rules, setRules] = useState<Rules>({ min_score: 60, min_years: 0, require_must_haves: true });
  const [screens, setScreens] = useState<ById<Screening>>({});
  const [finals, setFinals] = useState<ById<Decision>>({});
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return router.push("/login");
      try {
        const saved = await loadCandidates();
        setSaving(saved !== null);
        setCandidates(saved ?? []);
      } catch {
        setErrors(["Could not load your saved candidates. Refresh the page to try again. New profiles will not be saved until then."]);
      }
      setReady(true);
    })();
  }, [router]);

  const fail = (message: string) => setErrors((prev) => [...prev, message]);
  const letter = (c: Candidate) => `Candidate ${candidates.findIndex((x) => x.id === c.id) + 1}`;
  const nameOf = (c: Candidate) => (blind ? letter(c) : c.profile.name || c.file_name);

  const patch = async (id: string, change: Partial<Omit<Candidate, "id">>) => {
    setCandidates((prev) => prev.map((c) => (c.id === id ? { ...c, ...change } : c)));
    if (!saving) return;
    try {
      await updateCandidate(id, change);
    } catch {
      fail("A change could not be saved to your account. It will be lost when you leave this page.");
    }
  };

  const clearResults = () => { setMatches({}); clearScreens(); };
  const clearScreens = () => { setScreens({}); setFinals({}); };

  // ---------- step 1 ----------
  const addFiles = async (files: File[]) => {
    if (!files.length || busy) return;
    setErrors([]);
    let done = 0;
    let known = candidates;
    setBusy(`Reading ${files.length} resume${files.length > 1 ? "s" : ""}...`);
    await eachOf(files, async (file) => {
      try {
        const parsed = await parseResume(file);
        const email = parsed.profile.email.toLowerCase();
        const same = email ? known.find((c) => c.profile.email.toLowerCase() === email) : undefined;
        if (same) {
          // the same person again: refresh their profile instead of adding a copy
          await patch(same.id, { ...parsed, screening: null });
          const drop = <T,>(all: ById<T>) => Object.fromEntries(Object.entries(all).filter(([id]) => id !== same.id));
          setMatches(drop); setScreens(drop); setFinals(drop);
        } else {
          let added: Candidate = { ...parsed, id: crypto.randomUUID(), screening: null };
          if (saving) {
            try {
              added = await insertCandidate(parsed);
            } catch {
              fail(`${file.name}: the profile was made but could not be saved to your account.`);
            }
          }
          known = [added, ...known];
          setCandidates((prev) => [added, ...prev]);
        }
      } catch (e) {
        fail(`${file.name}: ${errorText(e).replace(`${file.name}: `, "")}`);
      }
      done += 1;
      setBusy(`Read ${done} of ${files.length} resumes...`);
    });
    setBusy("");
  };

  const remove = async (c: Candidate) => {
    if (!window.confirm(`Delete ${nameOf(c)}? This cannot be undone.`)) return;
    try {
      if (saving) await deleteCandidate(c.id);
      setCandidates((prev) => prev.filter((x) => x.id !== c.id));
    } catch {
      fail("Could not delete this candidate. Please try again.");
    }
  };

  // ---------- step 2 ----------
  const analyzeJob = async () => {
    setErrors([]);
    setBusy("Reading the job description...");
    try {
      const found = await readJob(jobText);
      setJob(found);
      setRules((r) => ({ ...r, min_years: found.min_years ?? 0 }));
      clearResults();
    } catch (e) {
      fail(errorText(e));
    }
    setBusy("");
  };

  const editRequirements = (requirements: Requirement[]) => {
    if (!job) return;
    setJob({ ...job, requirements });
    clearResults();
  };

  const runMatch = async () => {
    if (!job) return;
    const requirements = job.requirements.map((r) => ({ ...r, text: r.text.trim() })).filter((r) => r.text);
    if (!requirements.length) return setErrors(["Add at least one requirement first."]);
    setErrors([]);
    clearResults();
    let done = 0;
    setBusy(`Matching ${candidates.length} candidates...`);
    await eachOf(candidates, async (c) => {
      try {
        const match = await matchCandidate(c, requirements);
        setMatches((prev) => ({ ...prev, [c.id]: match }));
      } catch (e) {
        fail(`${nameOf(c)}: ${errorText(e)}`);
      }
      done += 1;
      setBusy(`Matched ${done} of ${candidates.length} candidates...`);
    });
    setBusy("");
  };

  // ---------- step 3 ----------
  const ranked = candidates.filter((c) => matches[c.id]).sort((a, b) => matches[b.id].score - matches[a.id].score);

  const remember = (c: Candidate, decision: Decision, decided_by: "assistant" | "recruiter") =>
    patch(c.id, {
      screening: { job_title: job?.title ?? "", score: matches[c.id].score, decision, decided_by, at: new Date().toISOString() },
    });

  const runScreen = async () => {
    setErrors([]);
    clearScreens();
    let done = 0;
    setBusy(`Screening ${ranked.length} candidates...`);
    await eachOf(ranked, async (c) => {
      try {
        const result = await screenCandidate(c, matches[c.id], job?.title ?? "", rules);
        setScreens((prev) => ({ ...prev, [c.id]: result }));
        await remember(c, result.decision, "assistant");
      } catch (e) {
        fail(`${nameOf(c)}: ${errorText(e)}`);
      }
      done += 1;
      setBusy(`Screened ${done} of ${ranked.length} candidates...`);
    });
    setBusy("");
  };

  const decide = (c: Candidate, d: Decision) => {
    setFinals((prev) => ({ ...prev, [c.id]: d }));
    remember(c, d, "recruiter");
  };

  const changeRules = (change: Partial<Rules>) => { setRules({ ...rules, ...change }); clearScreens(); };

  if (!ready) return <main className="flex min-h-screen items-center justify-center text-2xl font-bold text-white">Loading...</main>;

  const empty = (text: string, go: Step, label: string) => (
    <div className="flex min-h-[320px] flex-col items-center justify-center rounded-3xl border border-white/10 bg-white/[0.04] p-8 text-center">
      <p className="max-w-md text-lg leading-8 text-white/60">{text}</p>
      {go !== step && <button onClick={() => setStep(go)} className="mt-5 rounded-full border border-white/20 px-6 py-3 font-semibold hover:bg-white/10">{label}</button>}
    </div>
  );

  return (
    <main className="mx-auto min-h-screen w-full max-w-[1400px] px-4 py-8 text-white sm:px-8">
      <Link href="/recruiter" className="inline-flex items-center gap-2 text-white/60 hover:text-white"><ArrowLeft size={16} /> Recruiter dashboard</Link>
      <div className="mt-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-4xl font-semibold sm:text-5xl">Candidates</h1>
          <p className="mt-3 max-w-2xl leading-7 text-white/60">Turn resumes into profiles, match them to a job, and get a first screening result you can check.</p>
        </div>
        <button onClick={() => setBlind(!blind)} aria-pressed={blind} className="flex items-center gap-2 rounded-full border border-white/20 px-5 py-3 font-semibold hover:bg-white/10">
          {blind ? <EyeOff size={18} /> : <Eye size={18} />} {blind ? "Names hidden" : "Hide names"}
        </button>
      </div>

      {!saving && (
        <p className="mt-6 rounded-2xl border border-amber-300/30 bg-amber-400/10 p-4 text-amber-100">
          Saving is not set up yet, so profiles disappear when you leave this page.
        </p>
      )}

      <div role="tablist" className="mt-8 flex flex-wrap gap-2">
        {STEPS.map(([key, label]) => (
          <button key={key} role="tab" aria-selected={step === key} onClick={() => setStep(key)}
            className={`rounded-full border px-5 py-3 font-semibold ${step === key ? "border-white bg-white text-black" : "border-white/20 hover:bg-white/10"}`}>
            {label}
          </button>
        ))}
      </div>

      <div aria-live="polite">
        {busy && <p className="mt-6 font-semibold text-sky-200">{busy} The first run can take up to a minute.</p>}
        {errors.length > 0 && (
          <ul className="mt-6 space-y-1 rounded-2xl border border-rose-400/40 bg-rose-400/10 p-4 text-rose-100">{errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
        )}
      </div>

      {step === "profiles" && (
        <div className="mt-6 grid gap-6 lg:grid-cols-[340px_1fr]">
          <section className={PANEL}>
            <h2 className="text-2xl font-semibold">Add resumes</h2>
            <p className="mt-2 leading-7 text-white/60">The AI fills in each profile. Contact details and skills are checked against the resume.</p>
            <input ref={fileRef} type="file" multiple accept=".pdf,application/pdf" hidden
              onChange={(e) => { addFiles(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
            <button disabled={!!busy} onClick={() => fileRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); addFiles(Array.from(e.dataTransfer.files)); }}
              className="mt-5 flex w-full flex-col items-center gap-3 rounded-2xl border border-dashed border-sky-300/40 p-8 text-center hover:bg-white/5 disabled:opacity-40">
              <UploadCloud size={36} className="text-sky-300" />
              <span className="font-semibold">Drop PDFs here, or click to choose</span>
            </button>
          </section>
          <section className="space-y-5">
            {candidates.length === 0
              ? empty("No candidates yet. Add one or more PDF resumes to create their profiles.", "profiles", "")
              : candidates.map((c) => (
                <ProfileCard key={c.id} candidate={c} name={nameOf(c)} blind={blind}
                  onSave={(profile) => patch(c.id, { profile })} onDelete={() => remove(c)} />
              ))}
          </section>
        </div>
      )}

      {step === "match" && (
        <div className="mt-6 grid gap-6 lg:grid-cols-[420px_1fr]">
          <section className={PANEL}>
            <label htmlFor="job" className="font-display text-2xl font-semibold">Job description</label>
            <textarea id="job" value={jobText} onChange={(e) => setJobText(e.target.value)} maxLength={20000}
              placeholder="Paste the job description here" className={`${FIELD} mt-4 h-48 w-full resize-y p-4`} />
            <button onClick={analyzeJob} disabled={!!busy || !jobText.trim()} className={`${job ? PRIMARY.replace("bg-white ", "bg-white/70 ") : PRIMARY} mt-4`}>
              {job ? "Read the job again" : "Find the requirements"}
            </button>
            {job && (
              <>
                <h3 className="mt-7 text-xl font-semibold">What the job needs</h3>
                <p className="mt-1 text-sm leading-6 text-white/55">Fix anything the AI got wrong. Must-haves count double in the score.</p>
                <ul className="mt-4 space-y-3">
                  {job.requirements.map((r, i) => {
                    const change = (part: Partial<Requirement>) => editRequirements(job.requirements.map((x, j) => (j === i ? { ...x, ...part } : x)));
                    return (
                      <li key={i} className="rounded-2xl border border-white/10 p-3">
                        <div className="flex gap-2">
                          <input aria-label={`Requirement ${i + 1}`} value={r.text} maxLength={200} disabled={!!busy} onChange={(e) => change({ text: e.target.value })} className={`${FIELD} min-w-0 flex-1`} />
                          <button aria-label={`Remove requirement ${i + 1}`} disabled={!!busy} onClick={() => editRequirements(job.requirements.filter((_, j) => j !== i))} className="px-1 text-white/50 hover:text-white"><X size={18} /></button>
                        </div>
                        <label className="mt-2 flex items-center gap-2 text-sm text-white/70">
                          <input type="checkbox" checked={r.must_have} disabled={!!busy} onChange={(e) => change({ must_have: e.target.checked })} className="h-4 w-4 accent-sky-300" /> Must-have
                        </label>
                      </li>
                    );
                  })}
                </ul>
                {job.requirements.length < 20 && (
                  <button disabled={!!busy} onClick={() => editRequirements([...job.requirements, { text: "", must_have: false }])} className="mt-3 flex items-center gap-1 text-sm font-semibold text-sky-300">
                    <Plus size={16} /> Add a requirement
                  </button>
                )}
                <button onClick={runMatch} disabled={!!busy || !candidates.length} className={`${PRIMARY} mt-6`}>
                  Match {candidates.length} candidate{candidates.length === 1 ? "" : "s"}
                </button>
              </>
            )}
          </section>
          <section className="space-y-5">
            {candidates.length === 0
              ? empty("Add resumes first, then match them to a job.", "profiles", "Add resumes")
              : ranked.length === 0
                ? empty("Paste a job description, check the requirements, then match your candidates. Names and contact details are hidden from the AI at this step.", "match", "")
                : ranked.map((c, i) => <ResultCard key={c.id} rank={i + 1} name={nameOf(c)} match={matches[c.id]} />)}
          </section>
        </div>
      )}

      {step === "screen" && (
        <div className="mt-6 grid gap-6 lg:grid-cols-[340px_1fr]">
          <section className={PANEL}>
            <h2 className="text-2xl font-semibold">Your screening rules</h2>
            <label className="mt-5 block text-white/70">Minimum score: {rules.min_score}%
              <input type="range" min={0} max={100} step={5} value={rules.min_score} disabled={!!busy} onChange={(e) => changeRules({ min_score: Number(e.target.value) })} className="mt-2 w-full accent-sky-300" />
            </label>
            <label className="mt-5 block text-white/70">Minimum years of job experience
              <input type="number" min={0} max={40} step={0.5} value={rules.min_years} disabled={!!busy}
                onChange={(e) => changeRules({ min_years: Math.min(40, Math.max(0, Number(e.target.value) || 0)) })} className={`${FIELD} mt-2 w-full`} />
            </label>
            <label className="mt-5 flex items-start gap-3 text-white/70">
              <input type="checkbox" checked={rules.require_must_haves} disabled={!!busy} onChange={(e) => changeRules({ require_must_haves: e.target.checked })} className="mt-1 h-4 w-4 accent-sky-300" />
              Anyone missing a must-have is not a match
            </label>
            <button onClick={runScreen} disabled={!!busy || !ranked.length} className={`${PRIMARY} mt-6`}>
              Screen {ranked.length} candidate{ranked.length === 1 ? "" : "s"}
            </button>
            <p className="mt-4 text-sm leading-6 text-white/50">These are suggestions. You make the final decision, and no one is contacted.</p>
          </section>
          <section className="space-y-5">
            {ranked.length === 0
              ? empty("Match your candidates to a job first. Screening uses those results.", "match", "Match to a job")
              : ranked.map((c, i) => (
                <ResultCard key={c.id} rank={i + 1} name={nameOf(c)} match={matches[c.id]} screening={screens[c.id]}
                  final={finals[c.id]} onDecide={(d) => decide(c, d)} />
              ))}
          </section>
        </div>
      )}
    </main>
  );
}
