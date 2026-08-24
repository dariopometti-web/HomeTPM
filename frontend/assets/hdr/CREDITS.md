# HDR Environment Attribution

## studio_neutral_512.hdr
- **Source**: Poly Haven — [`studio_small_09`](https://polyhaven.com/a/studio_small_09) at 1K, downsampled to 512×256.
- **License**: CC0 (Creative Commons Public Domain).
- **Author**: Sergej Majboroda, Poly Haven.
- **Why this one**: chromatic imbalance 0.026 (extremely neutral), moderate dynamic range (lum_max 433), moderate hotspot (1.33%). Ideal for interior/product PBR rendering — no color dominants, soft studio light distribution, will not distort GLB material colors from Meshy.
- **Processing**: OpenCV INTER_AREA downscale (energy-preserving) → Radiance RGBE .hdr.
- **Final size**: ~403 KB (within the ≤500 KB mobile target).
