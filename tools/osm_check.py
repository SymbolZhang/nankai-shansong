"""Independently validate the CSV, raw snapshot and navigable graph with Python 3.9+."""
import csv
import gzip
import heapq
import json
import math
from collections import defaultdict
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "data"


def rows(name):
    with (DATA / name).open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def distances(graph, start):
    costs = {start: 0.0}
    queue = [(0.0, start)]
    while queue:
        d, u = heapq.heappop(queue)
        if d > costs[u]:
            continue
        for v, weight in graph[u].items():
            if d + weight < costs.get(v, math.inf):
                costs[v] = d + weight
                heapq.heappush(queue, (costs[v], v))
    return costs


def check():
    raw = json.loads(gzip.decompress((DATA / "osm.json.gz").read_bytes()))
    source = {f"{e['type']}/{e['id']}": e for e in raw["elements"]}
    campus = json.loads((DATA / "campus.json").read_bytes())
    assert campus["date"] == raw["osm3s"]["timestamp_osm_base"]
    candidates, buildings, stations = map(rows, ("screening.csv", "buildings.csv", "stations.csv"))
    assert [r for r in candidates if r["building"]] == buildings
    assert [r for r in candidates if r["kind"]] == stations
    assert len(buildings) == len(campus["buildings"])
    for name, records in (("buildings", buildings), ("stations", stations)):
        layer = json.loads((DATA / (name + ".geojson")).read_bytes())
        assert layer["type"] == "FeatureCollection" and len(layer["features"]) == len(records)
        for row, item in zip(records, layer["features"]):
            assert item["id"] == row["osm"]
            assert item["geometry"] == {"type": "Point", "coordinates": [float(row["lon"]), float(row["lat"])]}
            assert item["properties"]["decision"] == row["decision"]
    for r in candidates:
        t = source[r["osm"]]["tags"]
        assert r["name"] == (t.get("name:zh") or t.get("name", ""))
        assert r["decision"]
        assert all(r[k] == v for k, v in t.items() if k.startswith("addr:"))
    nodes, pois = campus["nodes"], campus["pois"]
    graph = defaultdict(dict)
    for a, b in campus["edges"]:
        assert 0 <= a < len(nodes) and 0 <= b < len(nodes) and b not in graph[a]
        weight = math.dist(nodes[a], nodes[b])
        assert math.isfinite(weight) and weight > 0
        graph[a][b] = graph[b][a] = weight
    assert len(stations) == len(pois) == len({p["name"] for p in pois})
    assert len(stations) == len({p["node"] for p in pois})
    for i, (s, p) in enumerate(zip(stations, pois)):
        assert s["inCampus"] == "True" and s["station"] == p["name"] and int(s["stationId"]) == i
        assert s["osm"] == p["osm"] and s["kind"] == p["kind"] and int(s["node"]) == p["node"]
        d = math.dist((p["x"], p["y"]), nodes[p["node"]])
        assert abs(d - float(s["distance"])) < 0.006 and d <= 100

    pickups = [p for p in pois if p["kind"] in ("商家", "校门")]
    drops = [p for p in pois if p not in pickups]
    pairs = []
    for pickup in pickups:
        costs = distances(graph, pickup["node"])
        assert len(costs) == len(nodes)
        for dest in drops:
            pairs.append((round(costs[dest["node"]], 2), pickup["name"], dest["name"]))
    assert pairs and len(pairs) == len(pickups) * len(drops)
    print(f"{len(nodes)} nodes, {len(campus['edges'])} edges, {len(pairs)} reachable pickup/drop pairs.")
    print("Shortest and longest (m)", min(pairs), max(pairs))


if __name__ == "__main__":
    check()
