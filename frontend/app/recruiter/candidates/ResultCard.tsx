"use client";

import { useState } from "react";
import { Check as CheckIcon, ChevronDown, Minus, X } from "lucide-react";
import { DECISIONS, type Check, type Decision, type Match, type Screening } from "@/lib/candidates";

const LOOK = {
  met: { label: "Yes", icon: CheckIcon, color: "text-emerald-300" },
  partial: { label: "Partly", icon: Minus, color: "text-amber-200" },
  missing: { label: "Not found", icon: X, color: "text-rose-300" },
};

const DECISION_COLOR: Record<Decision, string> = {
  advance: "border-emerald-300/40 bg-emerald-400/10 text-emerald-200",
  review: "border-amber-300/40 bg-amber-400/10 text-amber-100",
  no_match: "border-rose-300/40 bg-rose-400/10 text-rose-200",
};

function CheckRow({ check }: { check: Check }) {
  const { label, icon: Icon, color } = LOOK[check.status];
  return (
    <li className="flex gap-3 border-t border-white/10 py-3">
      <span className={`flex w-24 shrink-0 items-center gap-1.5 self-start text-sm font-semibold ${color}`}><Icon size={16} />{label}</span>
      <div className="min-w-0">
        <p>{check.requirement}{check.must_have && <span className="ml-2 text-sm text-sky-200">must-have</span>}</p>
        {check.quote && <p className="mt-1 break-words text-sm text-white/60">Resume says: &ldquo;{check.quote}&rdquo;</p>}
        {check.note && <p className="mt-1 text-sm text-white/45">{check.note}</p>}
      </div>
    </li>
  );
}

type Props = {
  rank: number;
  name: string;
  match: Match;
  screening?: Screening;
  final?: Decision;
  onDecide?: (d: Decision) => void;
};

export default function ResultCard({ rank, name, match, screening, final, onDecide }: Props) {
  const [open, setOpen] = useState(false);
  const met = match.checks.filter((c) => c.status === "met").length;
  const shown = final ?? screening?.decision;

  return (
    <article className="rounded-3xl border border-white/10 bg-white/[0.04] p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm text-white/50">Rank {rank}</p>
          <h3 className="mt-1 break-words text-2xl font-semibold">{name}</h3>
          {shown && (
            <p className={`mt-3 inline-block rounded-full border px-4 py-1.5 text-sm font-bold ${DECISION_COLOR[shown]}`}>
              {DECISIONS[shown]}{final && final !== screening?.decision ? " (your choice)" : ""}
            </p>
          )}
        </div>
        <div className="shrink-0 text-right">
          <p className="text-4xl font-semibold text-sky-300">{match.score}%</p>
          <p className="mt-1 text-sm text-white/45">{met} of {match.checks.length} met</p>
        </div>
      </div>

      {match.source === "rules" && (
        <p className="mt-3 text-sm text-amber-200">The AI was busy, so this was checked by keywords only. Run it again in a minute for a better result.</p>
      )}

      {screening ? (
        <>
          <h4 className="mt-5 font-semibold">Why</h4>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-white/70">{screening.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          <h4 className="mt-5 font-semibold">Questions for the first call</h4>
          <ol className="mt-2 list-decimal space-y-3 pl-5 text-white/75">
            {screening.questions.map((q) => (
              <li key={q.question}>{q.question}{q.listen_for && <p className="text-sm text-white/45">Listen for: {q.listen_for}</p>}</li>
            ))}
          </ol>
          {onDecide && (
            <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-white/10 pt-5">
              <span className="mr-2 text-sm text-white/60">Your decision:</span>
              {(Object.keys(DECISIONS) as Decision[]).map((d) => (
                <button key={d} onClick={() => onDecide(d)} aria-pressed={shown === d}
                  className={`rounded-full border px-4 py-2 text-sm font-semibold ${shown === d ? "border-white bg-white text-black" : "border-white/20 hover:bg-white/10"}`}>
                  {DECISIONS[d]}
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        <p className="mt-4 leading-7 text-white/70">{match.summary}</p>
      )}

      <button onClick={() => setOpen(!open)} aria-expanded={open} className="mt-4 flex items-center gap-1 text-sm font-semibold text-sky-300">
        {open ? "Hide the proof" : "Show the proof for each requirement"}
        <ChevronDown size={16} className={open ? "rotate-180" : ""} />
      </button>
      {open && <ul className="mt-3">{match.checks.map((c, i) => <CheckRow key={i} check={c} />)}</ul>}
    </article>
  );
}
