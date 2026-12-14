# Read-only ZWCAD 2020 helper: inspects DWG site plans without ever modifying source files.
# Usage: python tools/cad-3d/extract-site-3d.py <dwg_path>
import json
import sys
import time
import win32com.client


def inspect_dwg(dwg_path: str) -> dict:
    app = win32com.client.Dispatch("ZWCAD.Application.2020")
    app.Visible = False
    doc = app.Documents.Open(dwg_path, True)
    time.sleep(0.8)
    layers = {}
    blocks = []
    try:
        ms = doc.ModelSpace
        for i in range(ms.Count):
            try:
                ent = ms.Item(i)
                ly = ent.Layer
                layers[ly] = layers.get(ly, 0) + 1
                if ent.EntityName == "AcDbBlockReference":
                    ins = ent.InsertionPoint
                    blocks.append({
                        "name": ent.Name,
                        "layer": ly,
                        "x": round(ins[0], 1),
                        "y": round(ins[1], 1),
                        "rot": round(ent.Rotation, 4),
                    })
            except Exception:
                continue
    finally:
        doc.Close(False)
    return {
        "file": dwg_path,
        "top_layers": sorted(layers.items(), key=lambda x: -x[1])[:30],
        "blocks": blocks[:60],
    }


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python tools/cad-3d/extract-site-3d.py <dwg_path>")
        sys.exit(1)
    print(json.dumps(inspect_dwg(sys.argv[1]), ensure_ascii=False, indent=2))
