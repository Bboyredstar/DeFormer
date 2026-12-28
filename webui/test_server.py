"""Notes on the server: edits are never overwritten, and every replacement can be undone.  .venv/bin/python webui/test_server.py"""
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import server
from fastapi import HTTPException


def note(i, p=40, **more):
    return {"id": i, "on": float(i), "off": i + 0.5, "p": p, **more}


class NotesTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.folder = Path(self.tmp.name) / "song"
        self.folder.mkdir()
        self.job = {"id": "song", "status": "done", "stems": [{"name": "bass"}, {"name": "drums"}]}
        for patch in (mock.patch.object(server, "JOBS_DIR", Path(self.tmp.name)), mock.patch.dict(server.jobs, {"song": self.job}, clear=True)):
            patch.start()
            self.addCleanup(patch.stop)

    def write(self, name, data):
        (self.folder / name).write_text(json.dumps(data))

    def read(self, name):
        return server.read_json(self.folder / name)

    def run_model(self, stem, notes):
        """run_task with a stand-in for the model."""
        def fake(command, **_):
            self.command = command
            Path(command[4]).write_text(json.dumps({"notes": notes, "sensitivity": command[6]}))
            return mock.Mock(returncode=0)
        with mock.patch.object(server.subprocess, "run", fake):
            server.run_task(self.job, f"notes:{stem}")

    def put(self, rev, *notes):
        return server.put_notes("song", "bass", server.Notes(notes=list(notes), rev=rev))

    def test_first_run_keeps_a_raw_copy_and_later_runs_wait(self):
        self.run_model("bass", [note(0)])
        self.assertEqual(self.read("raw-bass.json")["notes"], [note(0)])
        self.put(0, note(0, 45))
        self.job["sensitivity"] = {"bass": "more"}
        self.run_model("bass", [note(0), note(1)])
        doc = server.get_notes("song")["bass"]
        self.assertEqual([n["p"] for n in doc["notes"]], [45])
        self.assertEqual(doc["raw"]["notes"], [note(0)])
        self.assertEqual((len(doc["take"]["notes"]), doc["take"]["sensitivity"]), (2, "more"))

    def test_notes_from_before_this_version_have_no_raw_copy(self):
        self.write("notes-bass.json", {"notes": [note(0)]})
        doc = server.get_notes("song")["bass"]
        self.assertEqual((doc["rev"], doc["raw"], doc["made"], doc["rules"]), (0, None, None, []))

    def test_an_old_page_cannot_overwrite_newer_notes(self):
        self.write("notes-bass.json", {"notes": [note(0)]})
        self.assertEqual(self.put(0, note(0, 41)), {"rev": 1})
        for rev in (0, None):
            with self.assertRaises(HTTPException) as caught:
                self.put(rev, note(0, 50))
            self.assertEqual(caught.exception.status_code, 409)
        self.assertEqual(self.read("notes-bass.json")["notes"][0]["p"], 41)

    def test_regenerate_and_go_back(self):
        self.write("notes-drums.json", {"notes": [note(0, 38)]})
        self.write("raw-drums.json", {"notes": [note(0, 36, v=80, ring=-3.5)]})
        self.write("drum-settings.json", {"rules": {"hat": False}, "keep": [0]})
        self.write("take-drums.json", {"notes": []})
        before = {f: self.read(f) for f in ("raw-drums.json", "drum-settings.json")}
        made = [note(7, 42, v=80, ring=-3.5)]
        server.regenerate("song", "drums", server.Regenerated(notes=made, made=made, rev=0, reason="listen", raw={"notes": made, "sensitivity": "more"}, keep=[7]))
        doc = server.get_notes("song")["drums"]
        self.assertEqual((doc["notes"], doc["made"], doc["raw"]["sensitivity"], doc["take"], doc["rev"]), (made, made, "more", None, 1))
        self.assertEqual(self.read("drum-settings.json"), {"rules": {"hat": False}, "keep": [7]})
        [version] = server.list_versions("song", "drums")
        self.assertEqual((version["reason"], version["count"]), ("listen", 1))

        with self.assertRaises(HTTPException):
            server.restore("song", "drums", 1, server.Restore(rev=0))
        server.restore("song", "drums", 1, server.Restore(rev=1))
        self.assertEqual({f: self.read(f) for f in before}, before)
        doc = server.get_notes("song")["drums"]
        self.assertEqual((doc["notes"], doc["rev"]), ([note(0, 38)], 2))
        self.assertEqual([v["reason"] for v in server.list_versions("song", "drums")], ["restore", "listen"])
        server.restore("song", "drums", 2, server.Restore(rev=2))
        self.assertEqual(server.get_notes("song")["drums"]["notes"], made)

    def test_a_refused_regeneration_leaves_everything(self):
        self.write("notes-bass.json", {"notes": [note(0)], "rev": 4})
        with self.assertRaises(HTTPException):
            server.regenerate("song", "bass", server.Regenerated(notes=[], made=[], rev=3, reason="rules"))
        self.assertEqual(self.read("notes-bass.json")["notes"], [note(0)])
        self.assertEqual(server.list_versions("song", "bass"), [])


if __name__ == "__main__":
    unittest.main()
