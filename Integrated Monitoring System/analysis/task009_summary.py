"""Reconcile formal Relay evidence and regenerate report tables and figures."""
from collections import Counter
import argparse
import csv
from hashlib import sha256
import json
from math import ceil
from pathlib import Path
from statistics import mean, median
from urllib.parse import parse_qs, urlparse


def records(folder, name, optional=False):
    path = folder / f"{name}.jsonl"
    if optional and not path.exists():
        return []
    return [json.loads(line) for line in path.read_text().splitlines() if line]


def document(folder, name):
    return json.loads((folder / f"{name}.json").read_bytes())


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def stats(values):
    ordered = sorted(values)
    if not ordered:
        return dict(n=0, mean_ms=None, median_ms=None, p95_ms=None, minimum_ms=None, maximum_ms=None)
    return dict(n=len(ordered), mean_ms=round(mean(ordered), 6), median_ms=median(ordered),
                p95_ms=ordered[ceil(.95 * len(ordered)) - 1], minimum_ms=ordered[0], maximum_ms=ordered[-1])


def segment(value, start, end, cutoff):
    if value is None:
        return "missing"
    if value < start:
        return "before"
    if value < end:
        return "window"
    return "drain" if value <= cutoff else "after-cutoff"


def map_rows(rows, field):
    index = {}
    for row in rows:
        key = row["eventId"]
        if key not in index or row[field] < index[key][field]:
            index[key] = row
    return index


def counts_for(rows, field, cutoff):
    return Counter(row["eventId"] for row in rows if row[field] <= cutoff)


def exact_scope(row, run):
    return row.get("runId", run) == run and row.get("eventId", run + ":0").startswith(run + ":")


def require_binding(profile, manifest, entry, manifest_sha):
    for key, expected in (("campaign", manifest["id"]), ("sourceSha256", manifest["sourceSha256"]),
                          ("buildSha256", manifest["buildSha256"]), ("manifestSha256", manifest_sha),
                          ("observedAssetMode", manifest["assetMode"]), ("transport", "ws"),
                          ("viewport", manifest["configuration"]["viewport"]),
                          ("id", entry["id"]), ("repetition", entry["repetition"]), ("offeredRate", entry["rate"]),
                          ("kind", entry["kind"])):
        if profile.get(key) != expected:
            raise ValueError(f"Mixed configuration or wrong run binding for {entry['id']}: {key}")
    if profile["status"] != "complete":
        raise ValueError("Incomplete run cannot enter formal summaries")


def choose_runs(campaign, manifest):
    index = records(campaign, "run-index")
    finished = [row for row in index if row["state"] in ("complete", "incomplete")]
    matrix = {entry["id"]: entry for entry in manifest["matrix"]}
    selected = {}
    rows = []
    for entry in manifest["pilotMatrix"] + manifest["matrix"]:
        matches = [row for row in finished if row["entry"] == entry["id"]]
        if not matches:
            rows.append({**entry, "entry": entry["id"], "status": "unexecuted", "inclusion": "none"})
        for item in matches:
            status = item["state"]
            inclusion = "pilot" if entry["kind"] == "pilot" else "excluded"
            if entry["id"] in matrix and status == "complete":
                if entry["id"] in selected:
                    raise ValueError("Multiple completed attempts for one slot")
                selected[entry["id"]] = item["runId"]
                inclusion = "formal"
            replaced = next((row.get("runId") for row in matches if row["attempt"] == item["attempt"] - 1), None)
            rows.append({**entry, "entry": entry["id"], "runId": item.get("runId"),
                         "status": status, "inclusion": inclusion, "attempt": item["attempt"],
                         "replaces": replaced, "reason": item.get("reason")})
    return selected, rows


def load_run(folder, meta):
    run = meta["runId"]
    tick_start, tick_end, cut = (meta[key] for key in ("windowStartEpochMs", "windowEndEpochMs", "drainCutoffEpochMs"))
    duration = (tick_end - tick_start) / 1000
    assert duration == meta["windowSeconds"]
    profile = document(folder, "run")
    assert profile["runId"] == run
    producer = records(folder, "producer")
    workers = {role: records(folder, f"{role}-journal") for role in ("analytics", "alerts")}
    deliveries = {role: records(folder, f"{role}-deliveries") for role in workers}
    gateway = records(folder, "gateway")
    browser = records(folder, "browser")
    network = records(folder, "network")
    queues = records(folder, "queues")
    clocks = records(folder, "clock")
    cohort_rows = [r for r in producer if r["phase"] == "measured" and tick_start <= r["scheduledAtEpochMs"] < tick_end]
    scheduled_sent = [r for r in cohort_rows if r["publishState"] == "sent" and exact_scope(r, run)]
    assert len({r["sequence"] for r in scheduled_sent}) == len(scheduled_sent)
    generated = {r["eventId"]: r for r in scheduled_sent if tick_start <= r["producedAtEpochMs"] < tick_end}
    confirmed = map_rows([r for r in cohort_rows if r["publishState"] == "confirmed" and r["eventId"] in generated],
                         "publishStateAtEpochMs")
    traffic = {
        "analytics": workers["analytics"], "alerts": workers["alerts"],
        "analytics_ack": [r for r in deliveries["analytics"] if r["action"] == "acked"],
        "alerts_ack": [r for r in deliveries["alerts"] if r["action"] == "acked"],
        "analytics_result": [r for r in deliveries["analytics"] if r["action"] == "result-confirmed"],
        "alerts_result": [r for r in deliveries["alerts"] if r["action"] == "result-confirmed"],
        "joined": [r for r in gateway if r["action"] == "paired"],
        "receipt": [r for r in browser if r["kind"] == "receipt" and r["clientId"] == "client-1" and r["transport"] == "ws"],
        "commit": [r for r in browser if r["kind"] == "commit" and r["clientId"] == "client-1" and r["transport"] == "ws"],
    }
    times = {key: ("processedAtEpochMs" if key in workers else "receivedAtEpochMs" if key == "receipt"
                   else "committedAtEpochMs" if key == "commit" else "epochMs") for key in traffic}
    indexes = {key: map_rows(value, times[key]) for key, value in traffic.items()}
    multiplicities = {key: counts_for(value, times[key], cut) for key, value in traffic.items()}
    wrong = {key: sum(not exact_scope(r, run) for r in value) for key, value in traffic.items()}
    identities = {row["eventId"] for row in producer if row["publishState"] == "sent"}
    unknown = {key: len(set(multiplicities[key]) - identities) for key in traffic}
    phase_names = ("pre-stop", "stopping", "absent", "starting", "post-ready")
    mark = meta["phases"]
    start_stop = mark.get("analytics-stop-requested")
    absent = mark.get("analytics-absent")
    restart = mark.get("analytics-restart-requested")
    ready = mark.get("analytics-ready")
    if meta["kind"] == "fault":
        assert tick_start <= start_stop <= absent <= restart <= ready < tick_end

    def phase(epoch):
        if meta["kind"] == "nominal":
            return "nominal"
        if epoch < start_stop:
            return phase_names[0]
        if epoch < absent:
            return phase_names[1]
        if epoch < restart:
            return phase_names[2]
        if epoch < ready:
            return phase_names[3]
        return phase_names[4]

    matched = []
    for event_id, sent in generated.items():
        produced = sent["producedAtEpochMs"]
        confirmation = confirmed.get(event_id, {})
        confirm_time = confirmation.get("publishStateAtEpochMs")
        stage = {key: indexes[key].get(event_id, {}).get(times[key]) for key in indexes}
        receiver = indexes["receipt"].get(event_id, {})
        dom = indexes["commit"].get(event_id, {})
        arrival = segment(stage["receipt"], tick_start, tick_end, cut)
        return_window = arrival in ("window", "drain")
        delivery_ms = stage["receipt"] - produced if return_window else None
        applied = segment(stage["commit"], tick_start, tick_end, cut)
        commit_ms = stage["commit"] - produced if applied in ("window", "drain") else None
        monotonic = (dom["committedMonotonicMs"] - receiver["receivedMonotonicMs"]
                     if "committedMonotonicMs" in dom and "receivedMonotonicMs" in receiver else None)
        anomalies = []
        for key, value in stage.items():
            if value is not None and value < produced:
                anomalies.append(key + "-before-generation")
        if confirm_time is not None and confirm_time < produced:
            anomalies.append("confirm-before-generation")
        if monotonic is not None and monotonic < 0:
            anomalies.append("negative-receipt-to-commit")
        if receiver and (receiver["cursor"] != sent["sequence"] or receiver["producedAtEpochMs"] != produced):
            anomalies.append("receipt-identity-mismatch")
        if dom and (dom["cursor"] != sent["sequence"] or dom["producedAtEpochMs"] != produced):
            anomalies.append("commit-identity-mismatch")
        if stage["commit"] is not None and (stage["receipt"] is None or stage["commit"] < stage["receipt"]):
            anomalies.append("commit-without-prior-receipt")
        matched.append(dict(run_id=run, entry=meta["id"], rate=meta["offeredRate"], event_id=event_id,
                            sequence=sent["sequence"], phase=phase(produced), produced_epoch_ms=produced,
                            scheduled_epoch_ms=sent["scheduledAtEpochMs"], confirm_epoch_ms=confirm_time,
                            confirm_while_absent=bool(confirm_time is not None and absent is not None and absent <= confirm_time < restart),
                            **{key + "_epoch_ms": val for key, val in stage.items()},
                            **{key + "_copies_by_cutoff": multiplicities[key][event_id] for key in indexes},
                            receipt_segment=arrival, commit_segment=applied,
                            receipt_latency_ms=delivery_ms, commit_latency_ms=commit_ms,
                            browser_receipt_to_commit_ms=round(monotonic, 6) if monotonic is not None else None,
                            row_visible_at_commit=dom.get("rowVisible"), anomalies="|".join(anomalies)))
    good = [r for r in matched if r["confirm_epoch_ms"] is not None]
    arrived = [r for r in good if r["receipt_segment"] in ("window", "drain")]
    commits = [r for r in good if r["commit_segment"] in ("window", "drain")]
    eligible = lambda group, key: [r[key] for r in group if r[key] is not None and not r["anomalies"]]
    receipt = stats(eligible(arrived, "receipt_latency_ms"))
    dom = stats(eligible(commits, "commit_latency_ms"))
    visible = sum(bool(r["row_visible_at_commit"]) for r in commits)
    distinct_commit_epoch = len({r["commit_epoch_ms"] for r in commits})
    duplicates = sum(max(0, multiplicities["receipt"][r["event_id"]] - 1) for r in good)
    cohort_sequences = {r["sequence"] for r in good}
    suppressed = sum(r["kind"] == "duplicate" and r.get("cursor") in cohort_sequences for r in browser)
    redeliveries = {role: sum(r["action"] == "delivered" and r["redelivered"] and r["eventId"] in confirmed
                              and r["epochMs"] <= cut for r in deliveries[role]) for role in deliveries}
    quality = {role: sum(r[role + "_copies_by_cutoff"] >= 1 for r in good)
               for role in ("analytics", "alerts", "analytics_ack", "alerts_ack", "analytics_result", "alerts_result", "joined")}
    sample_clock_errors = sum(not (r["before"]-1 <= r["epochMs"] <= r["after"]+1) or
                              abs(r["epochMs"]-r["monotonicEpochMs"]) > 5 for r in clocks)
    queue_names = ("analytics", "alerts", "results")
    queue_window = [q for q in queues if tick_start <= q["atEpochMs"] <= cut and "broker" in q]
    peak = lambda q, field: max((v["broker"]["queues"][q][field] for v in queue_window
                                if v["broker"]["queues"][q][field] is not None), default=None)
    within = sum(r["receipt_segment"] == "window" for r in arrived)
    summary = dict(run_id=run, entry=meta["id"], kind=meta["kind"], repetition=meta["repetition"],
                   offered_rate=meta["offeredRate"], window_seconds=duration, planned=profile["count"]-profile["warm"],
                   warmup_sent=sum(r["phase"]=="warmup" and r["publishState"]=="sent" for r in producer),
                   warmup_confirmed=sum(r["phase"]=="warmup" and r["publishState"]=="confirmed" for r in producer),
                   actual_sent=len(scheduled_sent), generated_in_window=len(generated),
                   generated_outside_window=len(scheduled_sent)-len(generated),
                   actual_generated_rate=round(len(generated)/duration, 6), confirmed=len(good),
                   unconfirmed=len(generated)-len(good), **quality,
                   received=len(arrived), committed=len(commits), commit_epoch_ticks=distinct_commit_epoch,
                   visible_at_commit=visible, missing=len(good)-len(arrived),
                   after_cutoff=sum(r["receipt_segment"] == "after-cutoff" for r in good),
                   duplicate_receipts=duplicates, cursor_duplicates_suppressed=suppressed,
                   broker_redelivered_analytics=redeliveries["analytics"], broker_redelivered_alerts=redeliveries["alerts"],
                   wrong_session_records=sum(wrong.values()), unexpected_unique_stage_ids=sum(unknown.values()),
                   until_window_end=within, drain_only=len(arrived)-within, steady_throughput=round(within/duration, 6),
                   elapsed_gen_span_ms=round(max(r["produced_epoch_ms"] for r in matched)
                                             -min(r["produced_epoch_ms"] for r in matched), 3) if matched else None,
                   full_drain_seconds=(cut-tick_end)/1000,
                   observed_drain_marker_offset_ms=mark["drain-end"]-cut,
                   interval_queue_samples=len(queue_window),
                   queue_sample_errors=sum("error" in q for q in queues),
                   **{f"peak_{q}_{field}": peak(q,field) for q in queue_names for field in ("ready","unacked")},
                   **{f"final_{q}_{field}":meta["finalBroker"]["queues"][q][field] for q in queue_names for field in ("ready","unacked")},
                   clock_samples=len(clocks), clock_max_host_bracket_ms=max((r["hostBracketMs"] for r in clocks),default=None),
                   clock_anomalous_samples=sample_clock_errors, event_anomaly_count=sum(bool(r["anomalies"]) for r in matched),
                   **{f"receipt_{k}":v for k,v in receipt.items()}, **{f"commit_{k}":v for k,v in dom.items()})
    recovery = None
    timeline = []
    phase_rows = []
    if meta["kind"] == "fault":
        affected = [r for r in good if r["confirm_while_absent"]]
        by_cut = lambda row, stage: row[stage + "_epoch_ms"] is not None and row[stage + "_epoch_ms"] <= cut
        caught = [r for r in affected if all(by_cut(r,s) for s in ("analytics","joined","receipt"))]
        done_epoch = max((max(r["analytics_epoch_ms"],r["joined_epoch_ms"],r["receipt_epoch_ms"]) for r in caught),default=None)
        first = min((r["receipt_epoch_ms"] for r in caught),default=None)
        phases = list(zip(phase_names, (tick_start,start_stop,absent,restart,ready),
                         (start_stop,absent,restart,ready,tick_end), strict=True))
        times_during = [q for q in queue_window if absent <= q["atEpochMs"] < ready]
        raw_peak = max((q["broker"]["queues"]["analytics"]["ready"] for q in times_during
                       if q["broker"]["queues"]["analytics"]["ready"] is not None),default=None)
        gateway_peak = max((q["gateway"]["queues"]["analytics"]["ready"] for q in times_during
                            if q["gateway"].get("queues")),default=None)
        recovery = dict(run_id=run,entry=meta["id"],original_pid=meta["analyticsOriginalPid"],
            new_pid=meta["analyticsReplacementPid"],stop_requested_epoch_ms=start_stop,absent_epoch_ms=absent,
            restart_requested_epoch_ms=restart,ready_epoch_ms=ready,process_absence_ms=restart-absent,
            gap_until_ready_ms=ready-absent, confirmed_during_absence=len(affected),
            alerts_processed_before_restart=sum(r["alerts_epoch_ms"] is not None and r["alerts_epoch_ms"]<restart for r in affected),
            analytics_recovered=sum(by_cut(r,"analytics") for r in affected),
            joined_recovered=sum(by_cut(r,"joined") for r in affected),
            browser_recovered=sum(by_cut(r,"receipt") for r in affected),
            all_three_recovered=len(caught),remaining_affected=len(affected)-len(caught),
            first_affected_receipt_from_ready_ms=first-ready if first is not None else None,
            catch_up_from_ready_ms=done_epoch-ready if affected and len(affected)==len(caught) else None,
            catch_up_from_restart_request_ms=done_epoch-restart if affected and len(affected)==len(caught) else None,
            peak_analytics_ready_gateway=gateway_peak,peak_analytics_ready_management=raw_peak,
            peak_analytics_unacked_management=summary["peak_analytics_unacked"],
            last_affected_epoch_ms=done_epoch, final_analytics_ready=summary["final_analytics_ready"],
            final_analytics_unacked=summary["final_analytics_unacked"],
            **{f"affected_receipt_{key}":val for key,val in stats(eligible(caught,"receipt_latency_ms")).items()})
        for name,lower,upper in phases:
            amount=sum(lower<=r["receipt_epoch_ms"]<upper for r in arrived)
            phase_rows.append(dict(entry=meta["id"],phase=name,duration_seconds=round((upper-lower)/1000,6),
                                   receipts=amount,receipts_per_second=round(1000*amount/(upper-lower),6) if upper>lower else None))
        timeline=[dict(entry=meta["id"],second=round((q["atEpochMs"]-tick_start)/1000,4),
                       broker_ready=q["broker"]["queues"]["analytics"]["ready"],
                       broker_unacked=q["broker"]["queues"]["analytics"]["unacked"],
                       gateway_ready=q["gateway"]["queues"]["analytics"]["ready"] if q["gateway"].get("queues") else None,
                       consumers=q["broker"]["queues"]["analytics"]["consumers"],
                       phase=phase(q["atEpochMs"])) for q in queue_window]
    case_rows = []
    if meta["kind"] == "fault":
        server = records(folder, "snapshots")
        for row in records(folder, "resilience"):
            result = row["result"]
            requests = [entry for entry in network if entry["kind"]=="request" and "/api/snapshot?" in entry["url"]
                        and row["startedEpochMs"]-5 <= entry["wallTime"]*1000 <= row["endedEpochMs"]]
            q = [parse_qs(urlparse(entry["url"]).query) for entry in requests]
            ids = {x["requestId"][0] for x in q}
            if len(requests)!=len(result["attempts"]) or len(ids)!=1:
                raise ValueError(f"Snapshot CDP correlation incomplete for {meta['id']}/{row['caseId']}")
            received = [entry for entry in server if entry["requestId"] in ids]
            disconnects = sum(entry["kind"]=="failed" and entry.get("errorText")=="net::ERR_INTERNET_DISCONNECTED"
                              and entry["networkId"] in {r["networkId"] for r in requests} for entry in network)
            if row["offline"] and (disconnects!=len(requests) or len(received)!=0):
                raise ValueError("Offline case has inconsistent network or server evidence")
            if row["caseId"]=="timeout-503-fresh":
                assert any(r["action"]=="delay-cancelled" and r["attempt"]==0 for r in received)
            case_rows.append(dict(run_id=run,entry=meta["id"],case_id=row["caseId"],profile=row["profile"],
                state=result["state"],attempts=len(result["attempts"]),
                timeouts=sum(a["outcome"]=="timeout" for a in result["attempts"]),
                status_sequence="/".join(str(a["status"]) if a["status"] is not None else "none" for a in result["attempts"]),
                outcomes="/".join(a["outcome"] for a in result["attempts"]),elapsed_ms=round(result["elapsedMs"],3),
                server_attempts=len({entry["attempt"] for entry in received}),cdp_offline_failures=disconnects,
                cache_unchanged=row["cacheUnchanged"],cache_before_id=row["cacheBeforeId"],
                cache_before_epoch_ms=row["cacheBeforeEpochMs"],cache_after_id=row["cacheAfterId"],
                cache_after_epoch_ms=row["cacheAfterEpochMs"],snapshot_id=result["snapshotId"],
                snapshot_epoch_ms=result["snapshotEpochMs"],stream_before=row["streamBefore"],stream_after=row["streamAfter"],
                ui_cursor=row["uiCursor"],gateway_cursor=row["gatewayCursor"]))
    return summary,matched,recovery,phase_rows,timeline,case_rows


def write_csv(path, rows):
    if not rows:
        path.write_text("")
        return
    columns = list(dict.fromkeys(key for row in rows for key in row))
    with path.open("w",newline="") as output:
        writer=csv.DictWriter(output,fieldnames=columns,lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def write_json(path, data):
    path.write_text(json.dumps(data,indent=2,allow_nan=False)+"\n")


def by_rate(summaries, detail):
    rows=[]
    for rate in sorted({r["offered_rate"] for r in summaries if r["kind"]=="nominal"}):
        group=[r for r in summaries if r["kind"]=="nominal" and r["offered_rate"]==rate]
        ids={r["run_id"] for r in group}
        eligible=[r for r in detail if r["run_id"] in ids and r["confirm_epoch_ms"] is not None and not r["anomalies"]]
        pooled_receipt=stats(r["receipt_latency_ms"] for r in eligible if r["receipt_latency_ms"] is not None)
        pooled_commit=stats(r["commit_latency_ms"] for r in eligible if r["commit_latency_ms"] is not None)
        numerator=sum(r["until_window_end"] for r in group)
        seconds=sum(r["window_seconds"] for r in group)
        denominator=sum(r["confirmed"] for r in group)
        sums=("planned","actual_sent","generated_in_window","generated_outside_window","confirmed","unconfirmed",
              "analytics","alerts","joined","received","committed","visible_at_commit","missing","duplicate_receipts",
              "cursor_duplicates_suppressed","broker_redelivered_analytics","broker_redelivered_alerts","drain_only",
              "clock_anomalous_samples","event_anomaly_count","wrong_session_records","unexpected_unique_stage_ids")
        rows.append(dict(offered_rate=rate,runs=len(group),total_seconds=seconds,run_entries="|".join(r["entry"] for r in group),
            **{key:sum(r[key] for r in group) for key in sums},
            actual_generated_rate=round(sum(r["generated_in_window"] for r in group)/seconds,6),
            steady_throughput=round(numerator/seconds,6),received_in_window=numerator,
            lowest_run_steady_rate=min(r["steady_throughput"] for r in group),
            highest_run_steady_rate=max(r["steady_throughput"] for r in group),
            smallest_run_p95_ms=min((r["receipt_p95_ms"] for r in group if r["receipt_p95_ms"] is not None),default=None),
            largest_run_p95_ms=max((r["receipt_p95_ms"] for r in group if r["receipt_p95_ms"] is not None),default=None),
            peak_analytics_ready=max((r["peak_analytics_ready"] for r in group if r["peak_analytics_ready"] is not None),default=None),
            peak_analytics_unacked=max((r["peak_analytics_unacked"] for r in group if r["peak_analytics_unacked"] is not None),default=None),
            completion_pct=round(100*sum(r["received"] for r in group)/denominator,6) if denominator else None,
            **{f"receipt_{key}":value for key,value in pooled_receipt.items()},
            **{f"commit_{key}":value for key,value in pooled_commit.items()}))
    return rows


def figures(directory, summary, rates, recovery, timeline):
    if not rates:
        return
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    matplotlib.rcParams.update({"svg.hashsalt":"relay-task009","font.family":"DejaVu Sans","font.size":10,
                                "axes.spines.top":False,"axes.spines.right":False,
                                "axes.edgecolor":"#678196","axes.labelcolor":"#17212e","text.color":"#17212e"})
    color="#245cc2"
    def save(fig,name):
        fig.tight_layout()
        fig.savefig(directory/(name+".svg"),metadata={"Date":None,"Creator":"Relay TASK-009 summarizer"})
        plt.close(fig)
    xs=[r["offered_rate"] for r in rates]
    fig,ax=plt.subplots(figsize=(7.6,4))
    ax.plot(xs,[r["receipt_median_ms"] for r in rates],"o-",color=color,label="Pooled median")
    ax.plot(xs,[r["receipt_p95_ms"] for r in rates],"s-",color="#ac552a",label="Pooled p95")
    for i,run in enumerate(r for r in summary if r["kind"]=="nominal"):
        ax.scatter(run["offered_rate"]+(run["repetition"]-2)*.17,run["receipt_p95_ms"],marker="x",
                   color="#59436f",label="Individual run p95" if i==0 else None)
    ax.set(title="Generation-to-browser latency by offered load",xlabel="Offered rate (events/s)",ylabel="Latency (ms)",xticks=xs)
    ax.grid(axis="y",alpha=.25);ax.legend(frameon=False)
    save(fig,"task009-load-latency")
    fig,ax=plt.subplots(figsize=(7.6,4))
    ax.plot(xs,xs,linestyle="--",color="#70849a",label="Configured rate")
    ax.plot(xs,[r["actual_generated_rate"] for r in rates],"^-",color="#117964",label="Actual generation")
    ax.plot(xs,[r["steady_throughput"] for r in rates],"o-",color=color,label="Unique receipts within window",alpha=.75)
    for i,run in enumerate(r for r in summary if r["kind"]=="nominal"):
        ax.scatter(run["offered_rate"]+(run["repetition"]-2)*.14,run["steady_throughput"],marker="x",
                   color="#59436f",label="Individual run receipts/s" if i==0 else None)
    ax.set(title="Offered, generated and delivered rates",xlabel="Offered rate (events/s)",ylabel="Events/s",xticks=xs)
    ax.grid(axis="y",alpha=.25);ax.legend(frameon=False)
    save(fig,"task009-throughput")
    if recovery:
        fig,axes=plt.subplots(len(recovery),1,figsize=(8,2.7*len(recovery)),squeeze=False,sharex=True)
        for ax,run in zip(axes[:,0],recovery,strict=True):
            points=[r for r in timeline if r["entry"]==run["entry"]]
            xs=[r["second"] for r in points]
            ax.step(xs,[r["gateway_ready"] for r in points],where="post",color=color,label="Ready · gateway")
            ax.step(xs,[r["broker_ready"] for r in points],where="post",color="#117964",alpha=.75,label="Ready · management")
            ax.step(xs,[r["broker_unacked"] for r in points],where="post",color="#ac552a",alpha=.8,label="Unacknowledged · management")
            start=run["window_start_epoch_ms"]
            ax.axvspan((run["absent_epoch_ms"]-start)/1000,(run["restart_requested_epoch_ms"]-start)/1000,
                       color="#ffd681",alpha=.45,label="Analytics absent")
            ax.axvline(60,color="#70849a",linestyle=":",label="Generation window end")
            ax.set(title=f"{run['entry']} · Analytics queue",ylabel="Sampled messages");ax.grid(axis="y",alpha=.2)
        axes[-1,0].set_xlabel("Seconds from measured generation window start")
        axes[0,0].legend(frameon=False,fontsize=8,ncol=2)
        save(fig,"task009-recovery-timeline")


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("campaign",type=Path)
    parser.add_argument("--output",type=Path,default=Path("integration/results/processed"))
    parser.add_argument("--figures",type=Path,default=Path("integration/figures"))
    args=parser.parse_args()
    campaign=args.campaign
    manifest=document(campaign,"manifest")
    manifest_sha=digest(campaign/"manifest.json")
    assert manifest_sha==document(campaign,"manifest-sha256")["sha256"]
    selected,index=choose_runs(campaign,manifest)
    summaries=[];detail=[];recovery=[];phases=[];timeline=[];resilience=[]; traces=[]
    for entry in manifest["matrix"]:
        if entry["id"] not in selected:
            continue
        folder=campaign/"runs"/selected[entry["id"]]
        meta=document(folder,"profile")
        require_binding(meta,manifest,entry,manifest_sha)
        s,d,r,p,t,c=load_run(folder,meta)
        summaries.append(s);detail.extend(d);phases.extend(p);timeline.extend(t);resilience.extend(c)
        if r:
            r["window_start_epoch_ms"]=meta["windowStartEpochMs"]
            recovery.append(r)
        if not traces and entry["kind"]=="nominal":
            trace=next((row for row in d if row["confirm_epoch_ms"] is not None and row["row_visible_at_commit"]
                        and row["receipt_segment"]=="window" and not row["anomalies"]),None)
            if trace:
                traces=[trace]
    outputs={
        "run-index":index,"per-run":summaries,"latency-throughput":by_rate(summaries,detail),
        "id-reconciliation":detail,"recovery":recovery,"recovery-phases":phases,"recovery-timeline":timeline,
        "resilience":resilience,"example-trace":traces,
    }
    args.output.mkdir(parents=True,exist_ok=True);args.figures.mkdir(parents=True,exist_ok=True)
    for name,rows in outputs.items():write_csv(args.output/f"task009-{name}.csv",rows)
    campaign_summary=dict(campaign=manifest["id"],manifestSha256=manifest_sha,sourceSha256=manifest["sourceSha256"],
        buildSha256=manifest["buildSha256"],assetMode=manifest["assetMode"],
        planned=len(manifest["matrix"]),completed=len(summaries),nominal=sum(r["kind"]=="nominal" for r in summaries),
        fault=len(recovery),incomplete_attempts=[r for r in index if r["status"]=="incomplete"],
        rates=outputs["latency-throughput"],per_run=summaries,recovery=recovery,resilience_cases=len(resilience),
        trace=traces,stage_time_uncertainty="same-host integer wall-clock epoch; bracket samples are checks, not corrections")
    write_json(args.output/"task009-campaign-summary.json",campaign_summary)
    figures(args.figures,summaries,outputs["latency-throughput"],recovery,timeline)
    print(json.dumps({k:campaign_summary[k] for k in ("campaign","planned","completed","nominal","fault","resilience_cases")}))


if __name__=="__main__":
    main()
