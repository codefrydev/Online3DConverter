# Online3D Converter

Offline, browser-based 3D CAD and polygon mesh viewer and batch converter.

## Supported Formats

- **Import:** STEP, IGES, BREP, STL, OBJ, PLY, GLB, glTF, 3MF, OFF
- **Export:** STL, OBJ, PLY, GLB, glTF, 3MF, OFF, DXF

## Run Locally

Serve the directory over HTTP (required for ES modules and the WASM worker):

```sh
python3 -m http.server 8080
```

Then open `http://localhost:8080`.
