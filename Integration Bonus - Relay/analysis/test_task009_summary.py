"""Small synthetic fixtures for the reducer only; never counted as evidence."""
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import unittest

from task009_summary import counts_for, load_run, require_binding, segment, stats, choose_runs


class SummaryTests(unittest.TestCase):
    def test_percentile_and_window_edges(self):
        self.assertEqual(stats([4, 1, 7, 20])["p95_ms"], 20)
        self.assertEqual(stats([4, 1, 7, 20])["median_ms"], 5.5)
        self.assertIsNone(stats([])["mean_ms"])
        self.assertEqual([segment(t, 100, 200, 210) for t in [None, 99, 100, 199, 200, 210, 211]],
                         ["missing", "before", "window", "window", "drain", "drain", "after-cutoff"])
        self.assertEqual(counts_for([{"eventId":"x","at":1},{"eventId":"x","at":2},{"eventId":"y","at":4}],"at",2),
                         {"x":2})

    def test_rejects_mixed_manifest_asset_mode_and_incomplete(self):
        manifest=dict(id="campaign",sourceSha256="source",buildSha256="build",assetMode="CDN",
                      configuration={"viewport":{"width":1440}})
        entry=dict(id="N01",repetition=1,rate=5,kind="nominal")
        profile=dict(campaign="campaign",sourceSha256="source",buildSha256="build",manifestSha256="manifest",
                     observedAssetMode="CDN",transport="ws",viewport={"width":1440},id="N01",repetition=1,
                     offeredRate=5,kind="nominal",status="complete")
        require_binding(profile,manifest,entry,"manifest")
        for key,value in [("sourceSha256","other"),("observedAssetMode","Local fallback"),("status","incomplete")]:
            with self.assertRaises(ValueError):
                require_binding({**profile,key:value},manifest,entry,"manifest")

    def test_index_retains_failure_replacement_and_unexecuted_slots(self):
        matrix=[dict(id=f"N0{i}",rate=5,kind="nominal",repetition=i) for i in (1,2)]
        with TemporaryDirectory() as tmp:
            path=Path(tmp)
            items=[dict(entry="N01",state="incomplete",attempt=1,runId="broken",reason="aborted"),
                   dict(entry="N01",state="complete",attempt=2,runId="next")]
            (path/"run-index.jsonl").write_text("".join(json.dumps(row)+"\n" for row in items))
            selected,index=choose_runs(path,{"pilotMatrix":[],"matrix":matrix})
            self.assertEqual(selected,{"N01":"next"})
            self.assertEqual([r["status"] for r in index],["incomplete","complete","unexecuted"])
            self.assertEqual(index[1]["replaces"],"broken")

    def test_reconciles_missing_duplicates_drain_and_visible_rows(self):
        with TemporaryDirectory() as tmp:
            folder=Path(tmp)
            meta=dict(runId="trace-1",id="N01",offeredRate=5,kind="nominal",repetition=1,windowSeconds=1,
                      windowStartEpochMs=1000,windowEndEpochMs=2000,drainCutoffEpochMs=2200,
                      phases={"drain-end":2200},
                      finalBroker={"queues":{role:{"ready":0,"unacked":0} for role in ("analytics","alerts","results")}})
            (folder/"run.json").write_text(json.dumps({"runId":"trace-1","count":4,"warm":1}))
            def evidence(name, rows):
                (folder/f"{name}.jsonl").write_text("".join(json.dumps(r)+"\n" for r in rows))
            committed=[(1,900),(2,1010),(3,1200),(4,1600)]
            def row(seq,**fields):
                return {"eventId":f"trace-1:{seq}","runId":"trace-1",**fields}
            evidence("producer",[row(i,phase="warmup" if i==1 else "measured",sequence=i,
                scheduledAtEpochMs=p,producedAtEpochMs=p,publishState=state,publishStateAtEpochMs=p+7)
                for i,p in committed for state in ("sent","confirmed")])
            for role in ("analytics","alerts"):
                evidence(role+"-journal",[row(i,processedAtEpochMs=p+10) for i,p in committed])
                evidence(role+"-deliveries",[row(i,epochMs=p+20,action=action,redelivered=False)
                          for i,p in committed for action in ("acked","delivered","result-confirmed")])
            evidence("gateway",[row(i,action="paired",epochMs=p+25) for i,p in committed])
            receipts=[row(i,kind="receipt",clientId="client-1",transport="ws",cursor=i,producedAtEpochMs=p,
                      receivedAtEpochMs=t,receivedMonotonicMs=t) for i,p,t in [(2,1010,1040),(2,1010,1045),(3,1200,2020)]]
            commits=[{**receipts[0],"kind":"commit","committedAtEpochMs":1050,"committedMonotonicMs":1050,"rowVisible":True}]
            evidence("browser",receipts+commits)
            for name in ("network","queues","clock"):
                evidence(name,[])
            s,*_=load_run(folder,meta)
            self.assertEqual([s[x] for x in ["confirmed","received","missing","duplicate_receipts","until_window_end",
                                            "drain_only","committed","visible_at_commit"]],[3,2,1,1,1,1,1,1])
            self.assertEqual(s["receipt_p95_ms"],820)


if __name__ == "__main__":
    unittest.main()
