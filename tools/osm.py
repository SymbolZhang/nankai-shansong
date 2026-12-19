"""Convert the Nankai Balitai Overpass snapshot to the teaching demo's offline map."""
import argparse
import csv
import gzip
import json
import math
import re
from collections import Counter, defaultdict, deque
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

DATA = Path(__file__).resolve().parents[1] / "data"
SNAPSHOT = DATA / "osm.json.gz"
BOUNDARY_ID = 48165388


def load(download):
    if download:
        url = "https://overpass-api.de/api/interpreter?"
        query = (DATA / "campus.overpassql").read_text(encoding="utf-8")
        request = Request(url + urlencode({"data": query}), headers={
            "User-Agent": "NankaiCampusDelivery/1.0 (educational OSM extract)"
        })
        with urlopen(request, timeout=150) as response:
            raw = response.read()
        result = json.loads(raw)
        if result.get("remark") or not any(e["id"] == BOUNDARY_ID for e in result["elements"]):
            raise RuntimeError(result.get("remark", "Incomplete response from Overpass"))
        SNAPSHOT.write_bytes(gzip.compress(raw, mtime=0))
    return json.loads(gzip.decompress(SNAPSHOT.read_bytes()))


class Projection:
    """Local equirectangular projection in metres, origin at the NW corner."""
    def __init__(self, bounds):
        self.west = bounds["minlon"]
        self.north = bounds["maxlat"]
        mid = math.radians((bounds["minlat"] + self.north) / 2)
        self.dx = 111412.84 * math.cos(mid) - 93.5 * math.cos(3 * mid)
        self.dy = 111132.92 - 559.82 * math.cos(2 * mid) + 1.175 * math.cos(4 * mid)
        self.width, self.height = self.xy({"lon": bounds["maxlon"], "lat": bounds["minlat"]})

    def xy(self, point):
        return (round((point["lon"] - self.west) * self.dx, 2),
                round((self.north - point["lat"]) * self.dy, 2))

    def lonlat(self, xy):
        return round(self.west + xy[0] / self.dx, 7), round(self.north - xy[1] / self.dy, 7)


def inside(point, ring):
    """Ray casting with an inclusive boundary (important for gates)."""
    x, y = point
    hit = False
    for (xa, ya), (xb, yb) in zip(ring, ring[1:]):
        if ((min(xa, xb) <= x <= max(xa, xb) and min(ya, yb) <= y <= max(ya, yb))
                and abs((x - xa) * (yb - ya) - (y - ya) * (xb - xa)) < 1e-6):
            return True
        if (ya > y) != (yb > y) and x < xa + (xb - xa) * (y - ya) / (yb - ya):
            hit = not hit
    return hit


def center(points):
    """Overpass 'out center' convention for a way or relation."""
    x, y = zip(*points)
    return (round((min(x) + max(x)) / 2, 2), round((min(y) + max(y)) / 2, 2))


def project_to_segment(point, a, b):
    x, y = point
    dx, dy = b[0] - a[0], b[1] - a[1]
    t = ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy or 1)
    t = max(0, min(1, t))
    return round(a[0] + t * dx, 2), round(a[1] + t * dy, 2)


def geometry(element, projection):
    if element["type"] == "node":
        return [projection.xy(element)]
    if element["type"] == "way":
        return list(map(projection.xy, element["geometry"]))
    # Campus multipolygon buildings in this extract have a single closed outer way.
    outer = [m["geometry"] for m in element["members"]
             if m.get("role") == "outer" and m.get("geometry")]
    if len(outer) == 1 and outer[0][0] == outer[0][-1]:
        return list(map(projection.xy, outer[0]))
    if element["bounds"]["minlat"] > projection.north:
        return []
    if "building" in element.get("tags", {}):
        raise ValueError(f"Review changed building relation {element['id']}")
    return []


def overlaps(points, boundary):
    """Also keep a building that straddles the boundary, for manual review."""
    if any(inside(p, boundary) for p in points) or any(inside(p, points) for p in boundary):
        return True

    def cross(a, b, c):
        return (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])

    return any(cross(a, b, p) * cross(a, b, q) < 0 and cross(p, q, a) * cross(p, q, b) < 0
               for a, b in zip(points, points[1:]) for p, q in zip(boundary, boundary[1:]))


def classify(record):
    tags, name = record["tags"], record["name"]
    if not record["inCampus"]:
        return "", "跨校界，中心点在校界外"
    if not name:
        return "", "缺少可核实的站名"
    if record["osm"] == "node/3110445578":
        return "", "与主楼建筑重复"
    if re.search("停用|在建|项目|施工|已拆|废弃", name):
        return "", "非营业或在建项目"
    if tags.get("barrier") == "gate" and name.endswith("门") and tags.get("locked") != "yes":
        return "校门", "校外来餐的交接点"
    if tags.get("amenity") in ("restaurant", "fast_food", "cafe", "food_court"):
        return "商家", "餐饮取餐点"
    if name == "南开大学北村":
        return "", "住宅片区，未定位至楼栋"
    if name in ("浴园", "小礼堂", "张长江风雨操场"):
        return "", "洗浴、礼堂或场地，非固定交接楼"
    if "building" not in tags:
        return "", "非可配送建筑或取餐点"
    if tags.get("building") in ("roof", "shed", "garage", "garages", "construction"):
        return "", "非使用中的目标楼宇"
    if re.search("宿舍|学生公寓|西区公寓", name) or tags["building"] == "dormitory":
        return "宿舍", "宿舍楼下交接"
    if tags["building"] == "apartments":
        return "住宅", "住户楼下交接"
    if re.search("行政楼|出版社", name):
        return "办公", "工作场所门口交接"
    if re.search("活动中心|体育馆|体育中心", name):
        return "其他", "活动场馆入口交接"
    if (tags["building"] in ("college", "university") or
            re.search("学院|图书馆|教学楼|艺术大楼|汉院", name)):
        return "教学", "教学科研或自习楼宇门口交接"
    return "", "用途待核实"


def map_layers():
    return dict(buildings=[], roads=[], green=[], water=[], pitches=[], pitchKinds=[], waterNames=[])


def layers_and_candidates(elements, proj, boundary):
    campus, nearby = map_layers(), map_layers()
    records, roads = [], []
    # An outer way with its own building tag can be the same footprint as its relation.
    outer_ids = {m["ref"] for e in elements if e["type"] == "relation" and "building" in e.get("tags", {})
                 for m in e["members"] if m.get("role") == "outer"}
    for e in elements:
        t = e.get("tags", {})
        if not t or e["id"] == BOUNDARY_ID:
            continue
        points = geometry(e, proj)
        if not points:
            continue
        x, y = center(points)
        on_campus = inside((x, y), boundary)
        is_building = "building" in t and t["building"] != "no"
        if is_building and e["type"] == "way" and e["id"] in outer_ids:
            continue
        intersects = on_campus or (is_building and overlaps(points, boundary))
        layer = campus if intersects else nearby
        name = t.get("name:zh") or t.get("name", "")
        feature = dict(name=name, points=points)
        if e["type"] == "way" and "highway" in t:
            roads.append((e, points))
            continue
        if len(points) > 2 and points[0] == points[-1]:
            if is_building:
                layer["buildings"].append(feature)
            elif t.get("natural") == "water":
                layer["water"].append(points)
                if name:
                    layer["waterNames"].append(dict(name=name, x=x, y=y))
            elif (t.get("landuse") in ("grass", "forest", "meadow", "recreation_ground")
                  or t.get("natural") in ("wood", "scrub", "grassland") or t.get("leisure") == "park"):
                layer["green"].append(points)
            elif t.get("leisure") in ("pitch", "track"):
                kind = "track" if t["leisure"] == "track" else t.get("sport", "generic")
                layer["pitches"].append(points)
                layer["pitchKinds"].append(kind)
        if intersects and (is_building or name or any(
                k in t for k in ("amenity", "shop", "tourism", "office", "leisure", "healthcare", "barrier"))):
            lon, lat = proj.lonlat((x, y))
            record = dict(osm=f"{e['type']}/{e['id']}", name=name, tags=t, x=x, y=y,
                          inCampus=on_campus, lon=lon, lat=lat)
            record["kind"], record["decision"] = classify(record)
            records.append(record)
    for layer in (campus, nearby):
        order = sorted(range(len(layer["pitches"])), key=lambda i:
                       {"track": 0, "generic": 1, "soccer": 2}.get(layer["pitchKinds"][i], 3))
        for key in ("pitches", "pitchKinds"):
            layer[key] = [layer[key][i] for i in order]
    campus["nearby"] = nearby
    return campus, records, roads


def campus_road_graph(campus, roads):
    """Join only at shared OSM nodes, preserving bridges and multi-level crossings."""
    boundary = campus["boundary"]
    xy, adjacency = {}, defaultdict(set)
    for e, points in roads:
        t, ids = e["tags"], e["nodes"]
        kind = t["highway"]
        allowed = (kind in {"service", "residential", "living_street", "footway", "unclassified",
                            "pedestrian", "cycleway", "path", "track"}
                   and t.get("access") not in {"private", "no"} and t.get("foot") != "no")
        # The west gate approach follows the fence. Between its two guard posts the
        # OSM road centreline briefly falls just outside the university polygon.
        corridor = set()
        if e["id"] == 543814288:
            i, j = sorted((ids.index(13277611462), ids.index(13277611461)))
            corridor = set(range(i, j))
        xy.update(zip(ids, points))
        last = None
        for i, (a, b) in enumerate(zip(ids, ids[1:])):
            u, v = xy[a], xy[b]
            if u == v:
                continue
            usable = allowed and (i in corridor or all(inside(p, boundary) for p in (u, v, center([u, v]))))
            if usable:
                adjacency[a].add(b)
                adjacency[b].add(a)
            target = (campus if usable else campus["nearby"])["roads"]
            if target is not last:
                target.append(dict(name=t.get("name", ""), kind=kind, points=[u]))
                last = target
            target[-1]["points"].append(v)

    remaining = set(adjacency)
    components = []
    while remaining:
        start = remaining.pop()
        queue, component = deque([start]), {start}
        while queue:
            for v in adjacency[queue.popleft()]:
                if v in remaining:
                    remaining.remove(v)
                    component.add(v)
                    queue.append(v)
        components.append(component)
    main = max(components, key=len)
    segments = sorted((a, b) for a in main for b in adjacency[a] if a < b)
    return xy, segments


def attach_stations(campus, records, xy, segments):
    """Project each station to the nearest real segment, then split each edge in order."""
    stations = [r for r in records if r["kind"]]
    split = defaultdict(set)
    # The two paired buildings share their OSM names. The suffixes below describe
    # their relative positions, not official campus designations.
    suffix = {"way/1337184531": "（北）", "way/1337184532": "（南）",
              "way/555894481": "（东）", "way/1357190636": "（西）"}
    campus["pois"] = []
    for station_id, record in enumerate(stations):
        p = (record["x"], record["y"])
        distance, segment, point = min(
            (math.dist(p, foot), (a, b), foot) for a, b in segments
            for foot in [project_to_segment(p, xy[a], xy[b])])
        if distance > 100:
            raise ValueError(f"Road too far from station {record['name']}: {distance:.1f} m")
        if min(math.dist(point, xy[k]) for k in segment) < 0.5:
            point = min((xy[k] for k in segment), key=lambda q: math.dist(point, q))
        split[segment].add(point)
        name = record["name"] + suffix.get(record["osm"], "")
        record.update(station=name, stationId=station_id, point=point,
                      distance=round(math.dist(p, point), 2))
    node_index, edges = {}, []
    for a, b in segments:
        points = sorted({xy[a], xy[b]} | split[a, b], key=lambda p: math.dist(xy[a], p))
        ids = [node_index.setdefault(p, len(node_index)) for p in points]
        edges.extend(zip(ids, ids[1:]))
    campus.update(nodes=list(node_index), edges=edges)
    for r in stations:
        r["node"] = node_index[r["point"]]
        poi = {k: r[k] for k in ("kind", "node", "x", "y", "osm", "lon", "lat")}
        campus["pois"].append(dict(name=r["station"], **poi))
    assert len(stations) == len({r["station"] for r in stations})
    assert len(node_index) == len({k for edge in edges for k in edge})
    assert len(edges) == len({tuple(sorted(edge)) for edge in edges})


def write_csv(name, records):
    keys = ["building", "amenity", "shop", "tourism", "office", "leisure", "healthcare", "barrier"]
    addresses = {"addr:full", "addr:city", "addr:district", "addr:street", "addr:housenumber", "addr:postcode"}
    addresses.update(k for r in records for k in r["tags"] if k.startswith("addr:"))
    fields = ["osm", "name", *keys, *sorted(addresses), "lon", "lat", "inCampus",
              "stationId", "station", "kind", "decision", "node", "distance"]
    with (DATA / name).open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fields, extrasaction="ignore")
        writer.writeheader()
        writer.writerows({**r["tags"], **r} for r in records)


def build(download=False):
    source = load(download)
    elements = source["elements"]
    site = next(e for e in elements if e["type"] == "way" and e["id"] == BOUNDARY_ID)
    projection = Projection(site["bounds"])
    boundary = geometry(site, projection)
    campus, records, roads = layers_and_candidates(elements, projection, boundary)
    campus.update(width=projection.width, height=projection.height, boundary=boundary,
                  date=source["osm3s"]["timestamp_osm_base"],
                  attribution="© OpenStreetMap contributors · ODbL 1.0")
    xy, segments = campus_road_graph(campus, roads)
    attach_stations(campus, records, xy, segments)
    write_csv("buildings.csv", [r for r in records if "building" in r["tags"]])
    write_csv("screening.csv", records)
    write_csv("stations.csv", [r for r in records if r["kind"]])
    (DATA / "campus.json").write_text(json.dumps(campus, ensure_ascii=False, separators=(",", ":")),
                                      encoding="utf-8")
    print(f"{len(elements)} OSM objects, {len(records)} candidates, {len(segments)} original road segments")
    print({k: len(v) for k, v in campus.items() if isinstance(v, list)})
    print(Counter(p["kind"] for p in campus["pois"]))
    write_geojson(campus, records)


def write_geojson(campus, records):
    """WGS 84 building centres and accepted stations as separate point layers."""
    for layer in ("buildings", "stations"):
        points = []
        for row in records:
            if layer == "buildings" and "building" not in row["tags"]:
                continue
            if layer == "stations" and not row["kind"]:
                continue
            props = {key: row.get(key) for key in ("name", "station", "stationId", "kind",
                     "decision", "inCampus", "node", "distance")}
            props.update({k: v for k, v in row["tags"].items()
                          if k.startswith("addr:") or k in {"building", "amenity", "shop"}})
            props["osm"] = row["osm"]
            points.append({"type": "Feature", "id": row["osm"], "properties": props,
                           "geometry": {"type": "Point", "coordinates": [row["lon"], row["lat"]]}})
        result = {"type": "FeatureCollection", "name": layer, "features": points,
                  "attribution": campus["attribution"], "timestamp": campus["date"]}
        (DATA / (layer + ".geojson")).write_text(
            json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download", action="store_true", help="Refresh the Overpass snapshot first")
    build(parser.parse_args().download)
