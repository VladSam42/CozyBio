# OME-Zarr Metadata for Neuroglancer

## Zarr v2 Store Structure

```
data.zarr/
├── .zgroup          {"zarr_format": 2}
├── .zattrs          OME-NGFF multiscales metadata
└── 0/               First (and only) resolution level
    ├── .zarray      Array metadata (shape, chunks, dtype, compressor)
    ├── .zattrs      {} (empty for arrays)
    └── {t}.{z}.{y}.{x}   Chunk files (blosc-compressed)
```

## .zattrs — OME-NGFF 0.4 Metadata

Neuroglancer supports versions: `0.4`, `0.5-dev`, `0.5` (v0.5 only with Zarr v3).

```json
{
  "multiscales": [{
    "version": "0.4",
    "name": "data",
    "axes": [
      {"name": "t", "type": "time", "unit": "second"},
      {"name": "z", "type": "space", "unit": "micrometer"},
      {"name": "y", "type": "space", "unit": "micrometer"},
      {"name": "x", "type": "space", "unit": "micrometer"}
    ],
    "datasets": [{
      "path": "0",
      "coordinateTransformations": [
        {"type": "scale", "scale": [1.0, 1.0, 0.09, 0.09]}
      ]
    }]
  }]
}
```

## Axis Requirements

Every axis must have `name`, `type`, and `unit`.

### Axis Types

| Type | Neuroglancer Behavior |
|------|----------------------|
| `space` | Spatial dimension (rendered as cross-sections / volume) |
| `time` | Time dimension (slider control, not rendered spatially) |
| `channel` | Channel dimension (name gets `'` suffix internally) |

### Supported Units

Neuroglancer parses units via a lookup table in `ome.js`:

**Space** (mapped to meters internally):
- SI prefixed meters: `micrometer`, `nanometer`, `millimeter`, `meter`, etc.
- Legacy: `angstrom`, `foot`, `inch`, `mile`, `yard`, `parsec`

**Time** (mapped to seconds internally):
- SI prefixed seconds: `second`, `millisecond`, `microsecond`, etc.
- Legacy: `minute`, `hour`, `day`

### CRITICAL: Missing Units Cause NaN

If an axis has no `unit` field, neuroglancer assigns `unit: ""` and `scale: 1`. When mixing unitless dimensions with metric dimensions in field-of-view calculations, the result is NaN. The viewer appears white with no rendering.

**Always set units.** In `volume.py`:

```python
_AXIS_UNIT = {"space": "micrometer", "time": "second"}
```

## .zarray — Array Metadata

```json
{
  "shape": [250, 35, 512, 708],
  "chunks": [1, 32, 128, 128],
  "dtype": "|u1",
  "fill_value": 0,
  "order": "C",
  "filters": null,
  "dimension_separator": ".",
  "compressor": {"id": "blosc", "cname": "lz4", "clevel": 5, "shuffle": 1, "blocksize": 0},
  "zarr_format": 2
}
```

- `dimension_separator: "."` — Chunk keys use dots: `125.1.2.2` (t=125, z=1, y=2, x=2)
- Supported compressors: `blosc` (with lz4/zstd/zlib), `gzip`, `zlib`
- Supported dtypes: `|u1` (uint8), `<u2` (uint16), `<f4` (float32), etc.

## Chunking Guidelines

Target ~128x128 spatial chunks, 1 for time/channel:

```python
_DEFAULT_CHUNKS = {"t": 1, "c": 1, "z": 32, "y": 128, "x": 128}
```

Each chunk ~0.5-1MB uncompressed for uint8. Blosc-lz4 compresses to ~200-500KB. A viewport needs 3-8 chunks per frame.

## Scale Transform

The `coordinateTransformations` array in each dataset defines the mapping from array indices to physical coordinates. Order matches the axes array.

For TZYX data with voxel size 0.09µm x 0.09µm and 1s time steps:

```json
{"type": "scale", "scale": [1.0, 1.0, 0.09, 0.09]}
```

Scale values are in the units declared by each axis.
