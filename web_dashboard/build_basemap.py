"""Build the dashboard's local SVG basemap from U.S. Census Bureau TIGERweb."""

import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen
from xml.sax.saxutils import escape

TIGERWEB = "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb"
WEST, SOUTH, EAST, NORTH = -77.49, 38.67, -76.57, 39.18
WIDTH, HEIGHT = 540, 384
LAYERS = [
    ("counties", "State_County", 1, "1=1"),
    ("water", "Hydro", 1, "AREAWATER >= 200000"),
    ("roads", "Transportation", 4, "1=1"),
    ("highways", "Transportation", 2, "1=1"),
]
# Label anchors are positioned for legibility in this regional view.
LABELS = [
    ("MARYLAND", -76.80, 39.135, "region"),
    ("VIRGINIA", -77.365, 38.745, "region"),
    ("Rockville", -77.15, 39.106, "place"),
    ("Silver Spring", -76.991, 39.020, "place"),
    ("Washington, DC", -77.01, 38.929, "place"),
    ("Arlington", -77.16, 38.874, "place"),
    ("Fairfax", -77.32, 38.846, "place"),
    ("Alexandria", -77.065, 38.783, "place"),
    ("Bowie", -76.72, 39.01, "place"),
    ("Potomac River", -77.024, 38.728, "river"),
]


def query(layer):
    name, service, layer_id, where = layer
    params = urlencode(
        {
            "f": "geojson",
            "where": where,
            "outFields": "NAME",
            "outSR": 4326,
            "geometry": f"{WEST},{SOUTH},{EAST},{NORTH}",
            "geometryType": "esriGeometryEnvelope",
            "inSR": 4326,
            "spatialRel": "esriSpatialRelIntersects",
            "maxAllowableOffset": 0.0003,
        }
    )
    with urlopen(f"{TIGERWEB}/{service}/MapServer/{layer_id}/query?{params}", timeout=25) as source:
        result = json.load(source)
    features = result.get("features")
    truncated = result.get("exceededTransferLimit") or result.get("properties", {}).get(
        "exceededTransferLimit"
    )
    if not features or truncated:
        raise ValueError(f"Incomplete TIGERweb result for {name}: {result.get('error', '')}")
    return name, features


def point(lon, lat):
    return (lon - WEST) * WIDTH / (EAST - WEST), (NORTH - lat) * HEIGHT / (NORTH - SOUTH)


def path(geometry):
    """Project GeoJSON lines and polygon rings using the map's lon/lat bounds."""
    kind = geometry["type"]
    coordinates = geometry["coordinates"]
    if kind == "MultiPolygon":
        coordinates = [ring for polygon in coordinates for ring in polygon]
    if kind == "LineString":
        coordinates = [coordinates]
    close = "Z" if kind.endswith("Polygon") else ""
    return "".join(
        "M" + "L".join(f"{x:.1f},{y:.1f}" for x, y in (point(*p[:2]) for p in line)) + close
        for line in coordinates
        if line
    )


def build():
    with ThreadPoolExecutor(max_workers=len(LAYERS)) as pool:
        layers = dict(pool.map(query, LAYERS))
    styles = {
        "counties": 'fill="none" stroke="#a4afa8" stroke-width="0.9" stroke-dasharray="3 2"',
        "water": 'fill="#bddce6" fill-rule="evenodd"',
        "roads": 'fill="none" stroke="#fffefa" stroke-width="0.75"',
        "highways": 'fill="none" stroke="#bdab8d" stroke-width="1.1"',
    }
    svg = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {WIDTH} {HEIGHT}">',
        "<title>Washington region basemap</title>",
        "<desc>Boundaries, roads and water from U.S. Census Bureau TIGERweb.</desc>",
        f'<rect width="{WIDTH}" height="{HEIGHT}" fill="#e9ece2"/>',
    ]
    for name in ("water", "roads", "highways", "counties"):
        paths = [path(feature["geometry"]) for feature in layers[name] if feature["geometry"]]
        svg.append(f"<g {styles[name]}>")
        svg.extend(f'<path d="{d}"/>' for d in paths if d)
        svg.append("</g>")
        print(f"{name}: {len(paths)} TIGERweb features")
    svg.append(
        '<g font-family="sans-serif" text-anchor="middle" paint-order="stroke" '
        'stroke="#f4f5ee" stroke-width="2.5">'
    )
    for label, lon, lat, kind in LABELS:
        x, y = point(lon, lat)
        style = {
            "region": 'fill="#556861" font-size="11" letter-spacing="1.4" font-weight="bold"',
            "place": 'fill="#344b53" font-size="10" font-weight="bold"',
            "river": 'fill="#355f74" font-size="9" font-style="italic"',
        }[kind]
        svg.append(f'<text x="{x:.1f}" y="{y:.1f}" {style}>{escape(label)}</text>')
    svg.extend(
        [
            "</g>",
            '<text x="510" y="24" fill="#344b53" font-family="sans-serif" '
            'font-size="12">↑ N</text>',
            "</svg>",
        ]
    )

    dist = Path(__file__).resolve().parent / "dist"
    (dist / "basemap.svg").write_text("\n".join(svg), encoding="utf-8")
    bounds = json.dumps(
        dict(west=WEST, south=SOUTH, east=EAST, north=NORTH, width=WIDTH, height=HEIGHT)
    )
    (dist / "basemap.js").write_text(f"const stopMap = {bounds};\n", encoding="utf-8")


if __name__ == "__main__":
    build()
