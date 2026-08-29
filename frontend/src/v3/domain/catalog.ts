// AUTO-GENERATED from /app/pipeline/variant-registry.json + meta.production.json
// Do not edit by hand. Regenerate via /app/pipeline/generate_catalog.py.

import type { VariantCatalogEntry } from "./types";

export const VARIANT_CATALOG: Record<string, VariantCatalogEntry> = {
  living_1x1: {
    id: "living_1x1",
    displayName: "Living",
    category: "living",
    cellsW: 1,
    cellsL: 1,
    kind: "room",
    runtimeAsset: require("../../../assets/2d/production/living_1x1/runtime.webp"),
    meta: {
      "variantId": "living_1x1",
      "schemaVersion": "v3.1",
      "nativePixel": {
            "width": 1408,
            "height": 768,
            "canvasConform": true,
            "note": "Pixel canvas of the production master. No destructive resampling applied."
      },
      "logicalFootprint": {
            "cellsW": 1,
            "cellsL": 1,
            "cellSizeM": 0.5,
            "source": "registry-declared"
      },
      "anchor": {
            "type": "floor-rhombus-center",
            "px": 703,
            "py": 510
      },
      "pivot": {
            "type": "same-as-anchor"
      },
      "floorCornersPx": [
            {
                  "role": "frontLeft",
                  "x": 703,
                  "y": 731
            },
            {
                  "role": "frontRight",
                  "x": 1173,
                  "y": 510
            },
            {
                  "role": "backRight",
                  "x": 704,
                  "y": 290
            },
            {
                  "role": "backLeft",
                  "x": 234,
                  "y": 511
            }
      ],
      "themePolicy": {
            "themeAgnostic": true,
            "rule": "One RGBA asset serves BOTH light and dark themes. Renderer MUST NOT apply tint, brightness, opacity, filter, blend-mode or color correction to room asset when theme changes. Only canvas/UI/grid/toolbar respond to theme.",
            "verifiedOn": [
                  "pure white",
                  "HomeTPM Light",
                  "warm neutral",
                  "50% gray",
                  "HomeTPM Dark",
                  "near-black",
                  "pure black",
                  "iso grid Light",
                  "iso grid Dark"
            ]
      },
      "qaGates": {
            "cutoutVisualPass": true,
            "geometryGoldenPass": "pending-user-approval",
            "themeGoldenPass": "pending-user-approval"
      },
      "runtimeChecksum": "e1e678f26103bdaf4416a03256c0ea1fab6cfbb94d5f6d92b7ca24286a5d08ac",
      "geometryConfidence": 0.798
},
  },
  bathroom_1x1: {
    id: "bathroom_1x1",
    displayName: "Bathroom",
    category: "bathroom",
    cellsW: 1,
    cellsL: 1,
    kind: "room",
    runtimeAsset: require("../../../assets/2d/production/bathroom_1x1/runtime.webp"),
    meta: {
      "variantId": "bathroom_1x1",
      "kind": "room",
      "schemaVersion": "v3.1",
      "nativePixel": {
            "width": 1408,
            "height": 768,
            "canvasConform": true
      },
      "logicalFootprint": {
            "cellsW": 1,
            "cellsL": 1,
            "cellSizeM": 0.5,
            "source": "registry-declared"
      },
      "anchor": {
            "type": "floor-rhombus-center",
            "px": 703,
            "py": 510
      },
      "pivot": {
            "type": "same-as-anchor"
      },
      "floorCornersPx": [
            {
                  "role": "frontLeft",
                  "x": 701,
                  "y": 736
            },
            {
                  "role": "frontRight",
                  "x": 1109,
                  "y": 487
            },
            {
                  "role": "backRight",
                  "x": 706,
                  "y": 284
            },
            {
                  "role": "backLeft",
                  "x": 298,
                  "y": 533
            }
      ],
      "themePolicy": {
            "themeAgnostic": true,
            "rule": "Renderer MUST NOT apply tint/brightness/opacity/filter/blend-mode."
      },
      "qaGates": {
            "cutout": "CUTOUT_PASS",
            "geometry": "GEOMETRY_PASS",
            "theme": "THEME_REVIEW_PENDING_HUMAN"
      },
      "runtimeChecksum": "dcff6f9f0d0f14d0ce45ac1a8f1c9e9f90ccc3285158132d3172781bc6320641",
      "geometryConfidence": 0.8
},
  },
  laundry_1x1: {
    id: "laundry_1x1",
    displayName: "Laundry",
    category: "utility",
    cellsW: 1,
    cellsL: 1,
    kind: "room",
    runtimeAsset: require("../../../assets/2d/production/laundry_1x1/runtime.webp"),
    meta: {
      "variantId": "laundry_1x1",
      "kind": "room",
      "schemaVersion": "v3.1",
      "nativePixel": {
            "width": 1408,
            "height": 768,
            "canvasConform": true
      },
      "logicalFootprint": {
            "cellsW": 1,
            "cellsL": 1,
            "cellSizeM": 0.5,
            "source": "registry-declared"
      },
      "anchor": {
            "type": "floor-rhombus-center",
            "px": 704,
            "py": 563
      },
      "pivot": {
            "type": "same-as-anchor"
      },
      "floorCornersPx": [
            {
                  "role": "frontLeft",
                  "x": 704,
                  "y": 741
            },
            {
                  "role": "frontRight",
                  "x": 1110,
                  "y": 564
            },
            {
                  "role": "backRight",
                  "x": 704,
                  "y": 386
            },
            {
                  "role": "backLeft",
                  "x": 298,
                  "y": 563
            }
      ],
      "themePolicy": {
            "themeAgnostic": true,
            "rule": "Renderer MUST NOT apply tint/brightness/opacity/filter/blend-mode."
      },
      "qaGates": {
            "cutout": "CUTOUT_PASS",
            "geometry": "GEOMETRY_PASS",
            "theme": "THEME_REVIEW_PENDING_HUMAN"
      },
      "runtimeChecksum": "a2b96b17eb502c704623e8bc41bdeb594100ca24575bfa704929c6d12fbef41d",
      "geometryConfidence": 0.836
},
  },
  living_large_2x1: {
    id: "living_large_2x1",
    displayName: "Living Large",
    category: "living",
    cellsW: 2,
    cellsL: 1,
    kind: "room",
    runtimeAsset: require("../../../assets/2d/production/living_large_2x1/runtime.webp"),
    meta: {
      "variantId": "living_large_2x1",
      "kind": "room",
      "schemaVersion": "v3.1",
      "nativePixel": {
            "width": 1456,
            "height": 720,
            "canvasConform": false
      },
      "logicalFootprint": {
            "cellsW": 2,
            "cellsL": 1,
            "cellSizeM": 0.5,
            "source": "registry-declared"
      },
      "anchor": {
            "type": "floor-rhombus-center",
            "px": 721,
            "py": 436
      },
      "pivot": {
            "type": "same-as-anchor"
      },
      "floorCornersPx": [
            {
                  "role": "frontLeft",
                  "x": 726,
                  "y": 694
            },
            {
                  "role": "frontRight",
                  "x": 1203,
                  "y": 434
            },
            {
                  "role": "backRight",
                  "x": 717,
                  "y": 179
            },
            {
                  "role": "backLeft",
                  "x": 240,
                  "y": 439
            }
      ],
      "themePolicy": {
            "themeAgnostic": true,
            "rule": "Renderer MUST NOT apply tint/brightness/opacity/filter/blend-mode."
      },
      "qaGates": {
            "cutout": "CUTOUT_PASS",
            "geometry": "GEOMETRY_PASS",
            "theme": "THEME_REVIEW_PENDING_HUMAN"
      },
      "runtimeChecksum": "c7058de85131c916b867011d804ad4df74d7f0671432bfd17f251f2574a80b16",
      "geometryConfidence": 0.918
},
  },
  kitchen_dining_2x1: {
    id: "kitchen_dining_2x1",
    displayName: "Kitchen · Dining",
    category: "kitchen",
    cellsW: 2,
    cellsL: 1,
    kind: "room",
    runtimeAsset: require("../../../assets/2d/production/kitchen_dining_2x1/runtime.webp"),
    meta: {
      "variantId": "kitchen_dining_2x1",
      "kind": "room",
      "schemaVersion": "v3.1",
      "nativePixel": {
            "width": 1456,
            "height": 720,
            "canvasConform": false
      },
      "logicalFootprint": {
            "cellsW": 2,
            "cellsL": 1,
            "cellSizeM": 0.5,
            "source": "registry-declared"
      },
      "anchor": {
            "type": "floor-rhombus-center",
            "px": 726,
            "py": 427
      },
      "pivot": {
            "type": "same-as-anchor"
      },
      "floorCornersPx": [
            {
                  "role": "frontLeft",
                  "x": 711,
                  "y": 699
            },
            {
                  "role": "frontRight",
                  "x": 1220,
                  "y": 415
            },
            {
                  "role": "backRight",
                  "x": 741,
                  "y": 155
            },
            {
                  "role": "backLeft",
                  "x": 232,
                  "y": 439
            }
      ],
      "themePolicy": {
            "themeAgnostic": true,
            "rule": "Renderer MUST NOT apply tint/brightness/opacity/filter/blend-mode."
      },
      "qaGates": {
            "cutout": "CUTOUT_PASS",
            "geometry": "GEOMETRY_PASS",
            "theme": "THEME_REVIEW_PENDING_HUMAN"
      },
      "runtimeChecksum": "e6670fd726ba0546e2402ccce399e6c5e54167b93171078475efc1e507543080",
      "geometryConfidence": 0.944
},
  },
  master_bedroom_2x1: {
    id: "master_bedroom_2x1",
    displayName: "Master Bedroom",
    category: "bedroom",
    cellsW: 2,
    cellsL: 1,
    kind: "room",
    runtimeAsset: require("../../../assets/2d/production/master_bedroom_2x1/runtime.webp"),
    meta: {
      "variantId": "master_bedroom_2x1",
      "kind": "room",
      "schemaVersion": "v3.1",
      "nativePixel": {
            "width": 1456,
            "height": 720,
            "canvasConform": false
      },
      "logicalFootprint": {
            "cellsW": 2,
            "cellsL": 1,
            "cellSizeM": 0.5,
            "source": "registry-declared"
      },
      "anchor": {
            "type": "floor-rhombus-center",
            "px": 727,
            "py": 452
      },
      "pivot": {
            "type": "same-as-anchor"
      },
      "floorCornersPx": [
            {
                  "role": "frontLeft",
                  "x": 723,
                  "y": 695
            },
            {
                  "role": "frontRight",
                  "x": 1289,
                  "y": 439
            },
            {
                  "role": "backRight",
                  "x": 732,
                  "y": 210
            },
            {
                  "role": "backLeft",
                  "x": 166,
                  "y": 466
            }
      ],
      "themePolicy": {
            "themeAgnostic": true,
            "rule": "Renderer MUST NOT apply tint/brightness/opacity/filter/blend-mode."
      },
      "qaGates": {
            "cutout": "CUTOUT_PASS",
            "geometry": "GEOMETRY_PASS",
            "theme": "THEME_REVIEW_PENDING_HUMAN"
      },
      "runtimeChecksum": "2dfbbc4b4043564f9056ed314d5743bce342af2e81c8ed89d34721ded5247b75",
      "geometryConfidence": 0.765
},
  },
  open_space_3x1: {
    id: "open_space_3x1",
    displayName: "Open Space",
    category: "living",
    cellsW: 3,
    cellsL: 1,
    kind: "room",
    runtimeAsset: require("../../../assets/2d/production/open_space_3x1/runtime.webp"),
    meta: {
      "variantId": "open_space_3x1",
      "kind": "room",
      "schemaVersion": "v3.1",
      "nativePixel": {
            "width": 1792,
            "height": 592,
            "canvasConform": false
      },
      "logicalFootprint": {
            "cellsW": 3,
            "cellsL": 1,
            "cellSizeM": 0.5,
            "source": "registry-declared"
      },
      "anchor": {
            "type": "floor-rhombus-center",
            "px": 1238,
            "py": 419
      },
      "pivot": {
            "type": "same-as-anchor"
      },
      "floorCornersPx": [
            {
                  "role": "frontLeft",
                  "x": 1071,
                  "y": 537
            },
            {
                  "role": "frontRight",
                  "x": 1574,
                  "y": 360
            },
            {
                  "role": "backRight",
                  "x": 1406,
                  "y": 301
            },
            {
                  "role": "backLeft",
                  "x": 903,
                  "y": 478
            }
      ],
      "themePolicy": {
            "themeAgnostic": true,
            "rule": "Renderer MUST NOT apply tint/brightness/opacity/filter/blend-mode."
      },
      "qaGates": {
            "cutout": "CUTOUT_PASS",
            "geometry": "GEOMETRY_PASS",
            "theme": "THEME_REVIEW_PENDING_HUMAN",
            "geometryApprovalSource": "human-manual-override"
      },
      "runtimeChecksum": "99d7cd3125bf3bd382fd32e8beb2dc4e241a6570a6387542c1f95fb799488969",
      "geometryConfidence": 1.0
},
  },
  living_xl_3x1: {
    id: "living_xl_3x1",
    displayName: "Living XL",
    category: "living",
    cellsW: 3,
    cellsL: 1,
    kind: "room",
    runtimeAsset: require("../../../assets/2d/production/living_xl_3x1/runtime.webp"),
    meta: {
      "variantId": "living_xl_3x1",
      "kind": "room",
      "schemaVersion": "v3.1",
      "nativePixel": {
            "width": 1792,
            "height": 592,
            "canvasConform": false
      },
      "logicalFootprint": {
            "cellsW": 3,
            "cellsL": 1,
            "cellSizeM": 0.5,
            "source": "registry-declared"
      },
      "anchor": {
            "type": "floor-rhombus-center",
            "px": 958,
            "py": 459
      },
      "pivot": {
            "type": "same-as-anchor"
      },
      "floorCornersPx": [
            {
                  "role": "frontLeft",
                  "x": 661,
                  "y": 573
            },
            {
                  "role": "frontRight",
                  "x": 1553,
                  "y": 402
            },
            {
                  "role": "backRight",
                  "x": 1256,
                  "y": 345
            },
            {
                  "role": "backLeft",
                  "x": 364,
                  "y": 516
            }
      ],
      "themePolicy": {
            "themeAgnostic": true,
            "rule": "Renderer MUST NOT apply tint/brightness/opacity/filter/blend-mode."
      },
      "qaGates": {
            "cutout": "CUTOUT_PASS",
            "geometry": "GEOMETRY_PASS",
            "theme": "THEME_REVIEW_PENDING_HUMAN",
            "geometryApprovalSource": "human-manual-override"
      },
      "runtimeChecksum": "7468c7f6d45d3bebdce2d88b7ce3a6ef572996f53416036e76af1b386326ae17",
      "geometryConfidence": 1.0
},
  },
  garden_2x2: {
    id: "garden_2x2",
    displayName: "Garden",
    category: "outdoor",
    cellsW: 2,
    cellsL: 2,
    kind: "outdoor",
    runtimeAsset: require("../../../assets/2d/production/garden_2x2/runtime.webp"),
    meta: {
      "variantId": "garden_2x2",
      "kind": "outdoor",
      "schemaVersion": "v3.1",
      "nativePixel": {
            "width": 1408,
            "height": 768,
            "canvasConform": true
      },
      "logicalFootprint": {
            "cellsW": 2,
            "cellsL": 2,
            "cellSizeM": 0.5,
            "source": "registry-declared"
      },
      "anchor": {
            "type": "floor-rhombus-center",
            "px": 703,
            "py": 422
      },
      "pivot": {
            "type": "same-as-anchor"
      },
      "floorCornersPx": [
            {
                  "role": "frontLeft",
                  "x": 703,
                  "y": 743
            },
            {
                  "role": "frontRight",
                  "x": 1248,
                  "y": 424
            },
            {
                  "role": "backRight",
                  "x": 703,
                  "y": 101
            },
            {
                  "role": "backLeft",
                  "x": 158,
                  "y": 420
            }
      ],
      "themePolicy": {
            "themeAgnostic": true,
            "rule": "Renderer MUST NOT apply tint/brightness/opacity/filter/blend-mode."
      },
      "qaGates": {
            "cutout": "CUTOUT_PASS",
            "geometry": "GEOMETRY_PASS",
            "theme": "THEME_REVIEW_PENDING_HUMAN"
      },
      "runtimeChecksum": "5daec414212150aadde51ad3eaf0e8b0e4f7aeb2a8c1f023ade8d9e910152103",
      "geometryConfidence": 0.974
},
  },
  office_1x1: {
    id: "office_1x1",
    displayName: "Office",
    category: "office",
    cellsW: 1,
    cellsL: 1,
    kind: "room",
    runtimeAsset: require("../../../assets/2d/production/office_1x1/runtime.webp"),
    meta: {
      "variantId": "office_1x1",
      "kind": "room",
      "schemaVersion": "v3.1",
      "nativePixel": {
            "width": 1408,
            "height": 768,
            "canvasConform": true
      },
      "logicalFootprint": {
            "cellsW": 1,
            "cellsL": 1,
            "cellSizeM": 0.5,
            "source": "registry-declared"
      },
      "anchor": {
            "type": "floor-rhombus-center",
            "px": 703,
            "py": 541
      },
      "pivot": {
            "type": "same-as-anchor"
      },
      "floorCornersPx": [
            {
                  "role": "frontLeft",
                  "x": 704,
                  "y": 741
            },
            {
                  "role": "frontRight",
                  "x": 1174,
                  "y": 541
            },
            {
                  "role": "backRight",
                  "x": 703,
                  "y": 342
            },
            {
                  "role": "backLeft",
                  "x": 233,
                  "y": 542
            }
      ],
      "themePolicy": {
            "themeAgnostic": true,
            "rule": "Renderer MUST NOT apply tint/brightness/opacity/filter/blend-mode."
      },
      "qaGates": {
            "cutout": "CUTOUT_PASS",
            "geometry": "GEOMETRY_PASS",
            "theme": "THEME_REVIEW_PENDING_HUMAN"
      },
      "runtimeChecksum": "33591a4283d7bb73af5a4f5a5a2c8b92d125dbf4e29ee8ae3edfe86c96061145",
      "geometryConfidence": 0.82
},
  },
  bedroom_1x1: {
    id: "bedroom_1x1",
    displayName: "Bedroom",
    category: "bedroom",
    cellsW: 1,
    cellsL: 1,
    kind: "room",
    runtimeAsset: require("../../../assets/2d/production/bedroom_1x1/runtime.webp"),
    meta: {
      "variantId": "bedroom_1x1",
      "kind": "room",
      "schemaVersion": "v3.1",
      "nativePixel": {
            "width": 1408,
            "height": 768,
            "canvasConform": true
      },
      "logicalFootprint": {
            "cellsW": 1,
            "cellsL": 1,
            "cellSizeM": 0.5,
            "source": "registry-declared"
      },
      "anchor": {
            "type": "floor-rhombus-center",
            "px": 704,
            "py": 522
      },
      "pivot": {
            "type": "same-as-anchor"
      },
      "floorCornersPx": [
            {
                  "role": "frontLeft",
                  "x": 703,
                  "y": 737
            },
            {
                  "role": "frontRight",
                  "x": 1163,
                  "y": 522
            },
            {
                  "role": "backRight",
                  "x": 705,
                  "y": 307
            },
            {
                  "role": "backLeft",
                  "x": 245,
                  "y": 522
            }
      ],
      "themePolicy": {
            "themeAgnostic": true,
            "rule": "Renderer MUST NOT apply tint/brightness/opacity/filter/blend-mode."
      },
      "qaGates": {
            "cutout": "CUTOUT_PASS",
            "geometry": "GEOMETRY_PASS",
            "theme": "THEME_REVIEW_PENDING_HUMAN"
      },
      "runtimeChecksum": "28e414fd8d462e249cd91181df5a3ff0a96f7099fa06a9a7d3d1067223e4030a",
      "geometryConfidence": 0.872
},
  },
  kids_bedroom_1x1: {
    id: "kids_bedroom_1x1",
    displayName: "Kids Room",
    category: "kids",
    cellsW: 1,
    cellsL: 1,
    kind: "room",
    runtimeAsset: require("../../../assets/2d/production/kids_bedroom_1x1/runtime.webp"),
    meta: {
      "variantId": "kids_bedroom_1x1",
      "kind": "room",
      "schemaVersion": "v3.1",
      "nativePixel": {
            "width": 1408,
            "height": 768,
            "canvasConform": true
      },
      "logicalFootprint": {
            "cellsW": 1,
            "cellsL": 1,
            "cellSizeM": 0.5,
            "source": "registry-declared"
      },
      "anchor": {
            "type": "floor-rhombus-center",
            "px": 707,
            "py": 519
      },
      "pivot": {
            "type": "same-as-anchor"
      },
      "floorCornersPx": [
            {
                  "role": "frontLeft",
                  "x": 719,
                  "y": 726
            },
            {
                  "role": "frontRight",
                  "x": 1130,
                  "y": 529
            },
            {
                  "role": "backRight",
                  "x": 695,
                  "y": 313
            },
            {
                  "role": "backLeft",
                  "x": 284,
                  "y": 510
            }
      ],
      "themePolicy": {
            "themeAgnostic": true,
            "rule": "Renderer MUST NOT apply tint/brightness/opacity/filter/blend-mode."
      },
      "qaGates": {
            "cutout": "CUTOUT_PASS",
            "geometry": "GEOMETRY_PASS",
            "theme": "THEME_REVIEW_PENDING_HUMAN"
      },
      "runtimeChecksum": "8f1fb0b78ba33425362b6a0330614eccc9cc81dd5f836bff76352e5c94088023",
      "geometryConfidence": 0.869
},
  },
  storage_1x1: {
    id: "storage_1x1",
    displayName: "Storage",
    category: "utility",
    cellsW: 1,
    cellsL: 1,
    kind: "room",
    runtimeAsset: require("../../../assets/2d/production/storage_1x1/runtime.webp"),
    meta: {
      "variantId": "storage_1x1",
      "kind": "room",
      "schemaVersion": "v3.1",
      "nativePixel": {
            "width": 1408,
            "height": 768,
            "canvasConform": true
      },
      "logicalFootprint": {
            "cellsW": 1,
            "cellsL": 1,
            "cellSizeM": 0.5,
            "source": "registry-declared"
      },
      "anchor": {
            "type": "floor-rhombus-center",
            "px": 702,
            "py": 526
      },
      "pivot": {
            "type": "same-as-anchor"
      },
      "floorCornersPx": [
            {
                  "role": "frontLeft",
                  "x": 700,
                  "y": 726
            },
            {
                  "role": "frontRight",
                  "x": 1089,
                  "y": 527
            },
            {
                  "role": "backRight",
                  "x": 705,
                  "y": 327
            },
            {
                  "role": "backLeft",
                  "x": 316,
                  "y": 526
            }
      ],
      "themePolicy": {
            "themeAgnostic": true,
            "rule": "Renderer MUST NOT apply tint/brightness/opacity/filter/blend-mode."
      },
      "qaGates": {
            "cutout": "CUTOUT_PASS",
            "geometry": "GEOMETRY_PASS",
            "theme": "THEME_REVIEW_PENDING_HUMAN"
      },
      "runtimeChecksum": "81daa9bbf9b4225b81505e79587d235284289919a9042e66d0c52de4a99d39ca",
      "geometryConfidence": 0.922
},
  },
  garden_pool_2x2: {
    id: "garden_pool_2x2",
    displayName: "Garden · Pool",
    category: "outdoor",
    cellsW: 2,
    cellsL: 2,
    kind: "outdoor",
    runtimeAsset: require("../../../assets/2d/production/garden_pool_2x2/runtime.webp"),
    meta: {
      "variantId": "garden_pool_2x2",
      "kind": "outdoor",
      "schemaVersion": "v3.1",
      "nativePixel": {
            "width": 1408,
            "height": 768,
            "canvasConform": true
      },
      "logicalFootprint": {
            "cellsW": 2,
            "cellsL": 2,
            "cellSizeM": 0.5,
            "source": "registry-declared"
      },
      "anchor": {
            "type": "floor-rhombus-center",
            "px": 704,
            "py": 409
      },
      "pivot": {
            "type": "same-as-anchor"
      },
      "floorCornersPx": [
            {
                  "role": "frontLeft",
                  "x": 704,
                  "y": 739
            },
            {
                  "role": "frontRight",
                  "x": 1320,
                  "y": 410
            },
            {
                  "role": "backRight",
                  "x": 704,
                  "y": 79
            },
            {
                  "role": "backLeft",
                  "x": 88,
                  "y": 408
            }
      ],
      "themePolicy": {
            "themeAgnostic": true,
            "rule": "Renderer MUST NOT apply tint/brightness/opacity/filter/blend-mode."
      },
      "qaGates": {
            "cutout": "CUTOUT_PASS",
            "geometry": "GEOMETRY_PASS",
            "theme": "THEME_REVIEW_PENDING_HUMAN"
      },
      "runtimeChecksum": "3a087a260bdab66d3e9752a58c92a3180adf36f11a23198b6a6388d197aad8be",
      "geometryConfidence": 0.947
},
  },
  terrace_2x2: {
    id: "terrace_2x2",
    displayName: "Terrace",
    category: "outdoor",
    cellsW: 2,
    cellsL: 2,
    kind: "outdoor",
    runtimeAsset: require("../../../assets/2d/production/terrace_2x2/runtime.webp"),
    meta: {
      "variantId": "terrace_2x2",
      "kind": "outdoor",
      "schemaVersion": "v3.1",
      "nativePixel": {
            "width": 1408,
            "height": 768,
            "canvasConform": true
      },
      "logicalFootprint": {
            "cellsW": 2,
            "cellsL": 2,
            "cellSizeM": 0.5,
            "source": "registry-declared"
      },
      "anchor": {
            "type": "floor-rhombus-center",
            "px": 703,
            "py": 421
      },
      "pivot": {
            "type": "same-as-anchor"
      },
      "floorCornersPx": [
            {
                  "role": "frontLeft",
                  "x": 706,
                  "y": 736
            },
            {
                  "role": "frontRight",
                  "x": 1239,
                  "y": 419
            },
            {
                  "role": "backRight",
                  "x": 701,
                  "y": 106
            },
            {
                  "role": "backLeft",
                  "x": 168,
                  "y": 423
            }
      ],
      "themePolicy": {
            "themeAgnostic": true,
            "rule": "Renderer MUST NOT apply tint/brightness/opacity/filter/blend-mode."
      },
      "qaGates": {
            "cutout": "CUTOUT_PASS",
            "geometry": "GEOMETRY_PASS",
            "theme": "THEME_REVIEW_PENDING_HUMAN"
      },
      "runtimeChecksum": "fd71cedc3d820298c12cfdc47cb1469f7674d04f6a4bbb4bbe68f91721b8ed3d",
      "geometryConfidence": 0.966
},
  },
};

export const VARIANT_LIST: VariantCatalogEntry[] = Object.values(VARIANT_CATALOG);
