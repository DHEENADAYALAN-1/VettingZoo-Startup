"use client";

import { useState } from "react";
import { ChevronDown, Mail, MapPin, Pencil, Phone, Trash2 } from "lucide-react";
import { DECISIONS, type Candidate, type Profile } from "@/lib/candidates";

type Props = {
  candidate: Candidate;
  name: string;
  blind: boolean;
  onSave: (profile: Profile) => void;
  onDelete: () => void;
};

const FIELDS = [["name", "Name"], ["email", "Email"], ["phone", "Phone"], ["location", "Location"]] as const;

export function experienceText(p: Profile) {
  if (p.years_experience === null) return "Years of experience not clear";
  if (p.years_experience > 0) return `${p.years_experience} years of job experience`;
  return p.internship_months ? `${p.internship_months} months of internships` : "No job experience listed";
}

export default function ProfileCard({ candidate, name, blind, onSave, onDelete }: Props) {
  const p = candidate.profile;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Profile | null>(null);

  return (
    <article className="rounded-3xl border border-white/10 bg-white/[0.04] p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="break-words text-2xl font-semibold">{name}</h3>
          <p className="mt-1 text-white/60">{[p.headline, experienceText(p)].filter(Boolean).join(". ")}</p>
        </div>
        <div className="flex shrink-0 gap-2">
          {!blind && (
            <button onClick={() => setDraft(draft ? null : p)} aria-label={`Edit ${name}`} className="rounded-full border border-white/20 p-2.5 hover:bg-white/10">
              <Pencil size={16} />
            </button>
          )}
          <button onClick={onDelete} aria-label={`Delete ${name}`} className="rounded-full border border-white/20 p-2.5 hover:bg-rose-400/20">
            <Trash2 size={16} />
          </button>
        </div>
      </div>

      {p.source === "rules" && (
        <p className="mt-3 text-sm text-amber-200">The AI was busy, so this is a basic profile. Upload the resume again later for a full one.</p>
      )}

      {draft && !blind ? (
        <form
          className="mt-4 grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => { e.preventDefault(); onSave(draft); setDraft(null); }}
        >
          {FIELDS.map(([key, label]) => (
            <label key={key} className="text-sm text-white/60">
              {label}
              <input
                value={draft[key]}
                onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                className="mt-1 w-full rounded-xl border border-white/15 bg-black/30 px-3 py-2 text-base text-white outline-none focus:border-sky-300"
              />
            </label>
          ))}
          <button className="rounded-full bg-white px-5 py-2.5 font-bold text-black sm:col-span-2">Save changes</button>
        </form>
      ) : !blind && (
        <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm text-white/70">
          {p.email && <span className="flex items-center gap-2 break-all"><Mail size={14} />{p.email}</span>}
          {p.phone && <span className="flex items-center gap-2"><Phone size={14} />{p.phone}</span>}
          {p.location && <span className="flex items-center gap-2"><MapPin size={14} />{p.location}</span>}
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {(open ? p.skills : p.skills.slice(0, 8)).map((s) => (
          <span key={s} className="rounded-full bg-sky-300/10 px-3 py-1 text-sm text-sky-100 ring-1 ring-sky-300/30">{s}</span>
        ))}
        {!open && p.skills.length > 8 && <span className="py-1 text-sm text-white/45">and {p.skills.length - 8} more</span>}
      </div>

      {candidate.screening && (
        <p className="mt-4 text-sm text-white/60">
          Last screening: {DECISIONS[candidate.screening.decision]}, {candidate.screening.score}%
          {candidate.screening.job_title && ` for ${candidate.screening.job_title}`}
        </p>
      )}

      <button onClick={() => setOpen(!open)} aria-expanded={open} className="mt-4 flex items-center gap-1 text-sm font-semibold text-sky-300">
        {open ? "Hide full profile" : "Show full profile"}
        <ChevronDown size={16} className={open ? "rotate-180" : ""} />
      </button>

      {open && (
        <div className="mt-4 space-y-5 border-t border-white/10 pt-5 text-white/75">
          {p.summary && !blind && <p className="leading-7">{p.summary}</p>}
          {p.experience.length > 0 && (
            <div>
              <h4 className="font-semibold text-white">Experience</h4>
              {p.experience.map((e, i) => (
                <div key={i} className="mt-3">
                  <p>{[e.title, e.company].filter(Boolean).join(", ")}{e.type === "internship" && !/intern/i.test(e.title) && " (internship)"}</p>
                  <p className="text-sm text-white/45">{[e.start, e.end].filter(Boolean).join(" to ")}</p>
                  {!blind && <ul className="mt-1 list-disc pl-5 text-sm leading-6">{e.highlights.map((h) => <li key={h}>{h}</li>)}</ul>}
                </div>
              ))}
            </div>
          )}
          {p.education.length > 0 && (
            <div>
              <h4 className="font-semibold text-white">Education</h4>
              {p.education.map((e, i) => <p key={i} className="mt-2">{[e.degree, e.school, e.year].filter(Boolean).join(", ")}</p>)}
            </div>
          )}
          {p.certifications.length > 0 && <p><span className="font-semibold text-white">Certificates: </span>{p.certifications.join(", ")}</p>}
          {p.languages.length > 0 && <p><span className="font-semibold text-white">Languages: </span>{p.languages.join(", ")}</p>}
          {!blind && p.links.length > 0 && <p className="break-all"><span className="font-semibold text-white">Links: </span>{p.links.join(", ")}</p>}
          {!blind && <p className="text-sm text-white/45">From {candidate.file_name}</p>}
        </div>
      )}
    </article>
  );
}
