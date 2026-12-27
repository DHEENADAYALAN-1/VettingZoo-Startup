import axios from "axios";
import { supabase } from "./supabaseClient";

const API = process.env.NEXT_PUBLIC_API_URL ?? "https://vettingzoo-startup.onrender.com";
const TIMEOUT = { timeout: 120000 };

export type Source = "gemini" | "rules";
export type Decision = "advance" | "review" | "no_match";

export type Profile = {
  name: string;
  email: string;
  phone: string;
  location: string;
  links: string[];
  headline: string;
  summary: string;
  skills: string[];
  experience: { title: string; company: string; type: "job" | "internship"; start: string; end: string; highlights: string[] }[];
  education: { degree: string; school: string; year: string }[];
  certifications: string[];
  languages: string[];
  years_experience: number | null;
  internship_months: number | null;
  source: Source;
};

export type SavedScreening = { job_title: string; score: number; decision: Decision; decided_by: "assistant" | "recruiter"; at: string };

export type Candidate = {
  id: string;
  file_name: string;
  profile: Profile;
  resume_text: string;
  screening: SavedScreening | null;
};

export type Requirement = { text: string; must_have: boolean };
export type Job = { title: string; min_years: number | null; requirements: Requirement[]; source: Source };
export type Check = { requirement: string; must_have: boolean; status: "met" | "partial" | "missing"; quote: string; note: string };
export type Match = { score: number; checks: Check[]; summary: string; source: Source };
export type Rules = { min_score: number; min_years: number; require_must_haves: boolean };
export type Screening = { decision: Decision; reasons: string[]; questions: { question: string; listen_for: string }[]; source: Source };

export const DECISIONS: Record<Decision, string> = {
  advance: "Move forward",
  review: "Needs a look",
  no_match: "Not a match",
};

export function errorText(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const detail = error.response?.data?.detail;
    if (typeof detail === "string") return detail;
    if (!error.response) return "Could not reach the server. It may be waking up, so wait a minute and try again.";
  }
  return "Something went wrong. Please try again.";
}

/** Runs fn over the items, two at a time, so the free AI limit is not hit too quickly. */
export async function eachOf<T>(items: T[], fn: (item: T) => Promise<void>) {
  const queue = [...items];
  const worker = async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await fn(item);
  };
  await Promise.all([worker(), worker()]);
}

// ---------- AI steps ----------

export async function parseResume(file: File): Promise<Omit<Candidate, "id" | "screening">> {
  const form = new FormData();
  form.append("resume", file);
  const { data } = await axios.post(`${API}/parse-resume`, form, TIMEOUT);
  return { file_name: data.filename, profile: data.profile, resume_text: data.resume_text };
}

export async function readJob(jobDescription: string): Promise<Job> {
  return (await axios.post(`${API}/job-requirements`, { job_description: jobDescription }, TIMEOUT)).data;
}

export async function matchCandidate(c: Candidate, requirements: Requirement[]): Promise<Match> {
  const body = { profile: c.profile, resume_text: c.resume_text, requirements };
  return (await axios.post(`${API}/match-candidate`, body, TIMEOUT)).data;
}

export async function screenCandidate(c: Candidate, match: Match, jobTitle: string, rules: Rules): Promise<Screening> {
  const body = { match, years_experience: c.profile.years_experience, job_title: jobTitle, rules };
  return (await axios.post(`${API}/screen-candidate`, body, TIMEOUT)).data;
}

// ---------- saved profiles (Supabase table from supabase/candidates.sql) ----------

const COLUMNS = "id, file_name, profile, resume_text, screening";

/** Returns null when the table is not there yet, so the page can still work without saving. */
export async function loadCandidates(): Promise<Candidate[] | null> {
  const { data, error } = await supabase.from("candidates").select(COLUMNS).order("created_at", { ascending: false });
  if (!error) return data as Candidate[];
  if (error.code === "PGRST205" || error.code === "42P01") return null;
  throw error;
}

export async function insertCandidate(c: Omit<Candidate, "id" | "screening">): Promise<Candidate> {
  const { data, error } = await supabase.from("candidates").insert(c).select(COLUMNS).single();
  if (error) throw error;
  return data as Candidate;
}

export async function updateCandidate(id: string, change: Partial<Omit<Candidate, "id">>) {
  const { error } = await supabase.from("candidates").update(change).eq("id", id);
  if (error) throw error;
}

export async function deleteCandidate(id: string) {
  const { error } = await supabase.from("candidates").delete().eq("id", id);
  if (error) throw error;
}
