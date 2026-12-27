"""Run from the backend folder:  venv\\Scripts\\python.exe -m unittest test_candidate_ai"""
import json
import unittest
from datetime import date

import candidate_ai as ai

RESUME = """PRIYA RAMAN
priya.raman@example.com | +91 98765 43210 | linkedin.com/in/priyaraman
Sales Manager, Acme Foods, Jan 2020 - Present
Led a team of 12 field sales reps across Tamil Nadu
Priya grew regional revenue by 30% in 2023
Skills: Salesforce, negotiation, forecasting
"""
REQS = [{"text": "Managed a sales team", "must_have": True}, {"text": "SAP experience", "must_have": False}]


def says(data):
    return lambda prompt: json.dumps(data)


def broken(prompt):
    raise RuntimeError("AI is down")


class Parsing(unittest.TestCase):
    def test_overlapping_jobs_count_once(self):
        today = date(2024, 1, 15)
        jobs = [{"start": "2020-01", "end": "2021-12"}, {"start": "2021-01", "end": "2022-12"}]
        self.assertEqual(ai.months_worked(jobs, today), 36)
        self.assertEqual(ai.months_worked([{"start": "2023-01", "end": "present"}], today), 13)
        self.assertEqual(ai.months_worked([{"start": "2020", "end": "2022"}], today), 24)
        self.assertIsNone(ai.months_worked([{"start": "", "end": ""}], today))

    def test_invented_details_are_dropped(self):
        p = ai.parse_profile(RESUME, says({
            "name": "Priya Raman", "email": "fake@evil.com", "skills": ["Salesforce", "Kubernetes"],
            "experience": [{"title": "Sales Manager", "company": "Acme Foods", "start": "2020-01", "end": "present"},
                           {"title": "CEO", "company": "Google", "start": "2000-01", "end": "2019-01"}]}))
        self.assertEqual(p["email"], "priya.raman@example.com")
        self.assertEqual(p["skills"], ["Salesforce"])
        self.assertEqual(len(p["experience"]), 1)

    def test_works_without_ai(self):
        p = ai.parse_profile(RESUME, broken)
        self.assertEqual((p["name"], p["email"], p["source"]), ("Priya Raman", "priya.raman@example.com", "rules"))
        self.assertIn("98765", p["phone"])
        self.assertIsNone(p["years_experience"])


class Matching(unittest.TestCase):
    profile = {"name": "Priya Raman", "email": "priya.raman@example.com", "phone": "+91 98765 43210", "links": []}

    def test_ai_never_sees_identity(self):
        seen = []
        ai.match_candidate(self.profile, RESUME, REQS, lambda p: seen.append(p) or "{}")
        for secret in ("priya", "raman", "98765", "example.com"):
            self.assertNotIn(secret, seen[0].lower())

    def test_met_without_real_quote_becomes_partial(self):
        r = ai.match_candidate(self.profile, RESUME, REQS, says({"checks": [
            {"id": 0, "status": "met", "quote": "Led a team of 12 field sales reps"},
            {"id": 1, "status": "met", "quote": "Five years running SAP"}]}))
        self.assertEqual([c["status"] for c in r["checks"]], ["met", "partial"])
        self.assertEqual(r["score"], 83)

    def test_works_without_ai(self):
        r = ai.match_candidate(self.profile, RESUME, REQS, broken)
        self.assertEqual(r["source"], "rules")
        self.assertEqual(len(r["checks"]), 2)


class Screening(unittest.TestCase):
    rules = {"min_score": 60, "min_years": 3, "require_must_haves": True}

    def match(self, status="met", score=90, source="gemini"):
        return {"score": score, "source": source, "checks": [
            {"requirement": "SQL", "must_have": True, "status": status, "quote": "", "note": ""}]}

    def test_decisions(self):
        for match, years, want in [
            (self.match(), 5, "advance"),
            (self.match("missing"), 5, "no_match"),
            (self.match("partial"), 5, "review"),
            (self.match(), 1, "no_match"),
            (self.match(), None, "review"),
            (self.match(score=50), 5, "review"),
            (self.match(score=20), 5, "no_match"),
            (self.match("missing", source="rules"), 5, "review"),  # never turned down without the AI
        ]:
            self.assertEqual(ai.screen_decision(match, years, self.rules)[0], want, (match, years))

    def test_questions_without_ai(self):
        q, source = ai.screening_questions(self.match("missing"), "", broken)
        self.assertEqual((len(q), source), (1, "rules"))


if __name__ == "__main__":
    unittest.main()
