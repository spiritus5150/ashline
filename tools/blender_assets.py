#!/usr/bin/env python3
"""
Headless Blender 4.0 AAA procedural 3D asset & rigging pipeline for ASHLINE v4.

Produces 65 metric-scale, zero-embedded-texture .glb assets in public/assets/models/:
- 21 named shared PBR materials (remapped by AssetLoader.ts to shared GPU textures)
- Baked Vertex Color AO (COLOR_0) with ground contact, overhang/crevice darkening & ash dust
- Consistent world-meter triplanar UVs (0.28-0.34 UV/m for interstitial architecture & props)
- 3 articulated 24-bone Identity-Rest-Frame SkinnedMesh humanoids with widened hip/clavicle weights
- 5 socketed weapons with Grip_L, Muzzle_Point, Eject_Port, Mag_Pivot & animated parts
- Heavy biomechanical Harvester & Stalker TriPod kits with sockets, vent flaps & clawed feet
- 45+ enterable architectural kits, interstitial street props, vehicles & grounded loot containers
"""
import math
import os
import random
import bpy
import bmesh
from mathutils import Vector, Euler, Matrix

OUT_DIR = "/home/antigravity/ashline/public/assets/models"

# ==============================================================================
# 21 EXACT SHARED PBR MATERIAL DEFINITIONS (Zero Embedded PNG Textures!)
# ==============================================================================
MAT_DEFS = {
    "pbr_concrete": {
        "color": (0.58, 0.57, 0.55, 1.0),
        "metallic": 0.04,
        "roughness": 0.88,
        "double_sided": False,
    },
    "pbr_asphalt": {
        "color": (0.22, 0.23, 0.25, 1.0),
        "metallic": 0.06,
        "roughness": 0.56,
        "double_sided": False,
    },
    "pbr_sidewalk": {
        "color": (0.52, 0.51, 0.49, 1.0),
        "metallic": 0.04,
        "roughness": 0.85,
        "double_sided": False,
    },
    "pbr_brick_ruin": {
        "color": (0.44, 0.25, 0.19, 1.0),
        "metallic": 0.04,
        "roughness": 0.90,
        "double_sided": False,
    },
    "pbr_corrugated": {
        "color": (0.64, 0.66, 0.68, 1.0),
        "metallic": 0.62,
        "roughness": 0.58,
        "double_sided": True,
    },
    "pbr_gothic_stone": {
        "color": (0.45, 0.44, 0.42, 1.0),
        "metallic": 0.04,
        "roughness": 0.86,
        "double_sided": False,
    },
    "pbr_rusted_metal": {
        "color": (0.46, 0.35, 0.28, 1.0),
        "metallic": 0.68,
        "roughness": 0.64,
        "double_sided": False,
    },
    "pbr_ash_earth": {
        "color": (0.24, 0.23, 0.22, 1.0),
        "metallic": 0.02,
        "roughness": 0.94,
        "double_sided": False,
    },
    "pbr_sandbag": {
        "color": (0.46, 0.42, 0.32, 1.0),
        "metallic": 0.02,
        "roughness": 0.92,
        "double_sided": False,
    },
    "pbr_window_facade": {
        "color": (0.11, 0.14, 0.17, 1.0),
        "metallic": 0.55,
        "roughness": 0.24,
        "double_sided": True,
    },
    "pbr_carapace": {
        "color": (0.19, 0.21, 0.25, 1.0),
        "metallic": 0.84,
        "roughness": 0.32,
        "double_sided": False,
    },
    "pbr_tactical_fabric": {
        "color": (0.38, 0.40, 0.37, 1.0),
        "metallic": 0.05,
        "roughness": 0.78,
        "double_sided": True,
    },
    "pbr_dark_alloy": {
        "color": (0.13, 0.14, 0.16, 1.0),
        "metallic": 0.82,
        "roughness": 0.38,
        "double_sided": False,
    },
    "pbr_gunmetal": {
        "color": (0.22, 0.23, 0.26, 1.0),
        "metallic": 0.88,
        "roughness": 0.28,
        "double_sided": False,
    },
    "pbr_polymer": {
        "color": (0.09, 0.095, 0.10, 1.0),
        "metallic": 0.12,
        "roughness": 0.76,
        "double_sided": False,
    },
    "pbr_painted_chassis": {
        "color": (0.72, 0.72, 0.72, 1.0),
        "metallic": 0.48,
        "roughness": 0.50,
        "double_sided": False,
    },
    "pbr_emissive_amber": {
        "color": (1.0, 0.56, 0.14, 1.0),
        "metallic": 0.10,
        "roughness": 0.18,
        "emission": (1.0, 0.48, 0.10, 1.0),
        "emission_strength": 5.5,
        "double_sided": False,
    },
    "pbr_emissive_crimson": {
        "color": (1.0, 0.16, 0.08, 1.0),
        "metallic": 0.10,
        "roughness": 0.16,
        "emission": (1.0, 0.12, 0.06, 1.0),
        "emission_strength": 6.5,
        "double_sided": False,
    },
    "pbr_emissive_cyan": {
        "color": (0.20, 0.86, 1.0, 1.0),
        "metallic": 0.12,
        "roughness": 0.16,
        "emission": (0.16, 0.84, 1.0, 1.0),
        "emission_strength": 5.5,
        "double_sided": False,
    },
    "pbr_emissive_emerald": {
        "color": (0.20, 0.96, 0.54, 1.0),
        "metallic": 0.12,
        "roughness": 0.16,
        "emission": (0.18, 1.0, 0.52, 1.0),
        "emission_strength": 6.0,
        "double_sided": False,
    },
    "pbr_emissive_visor": {
        "color": (0.18, 0.65, 0.78, 1.0),
        "metallic": 0.85,
        "roughness": 0.14,
        "emission": (0.22, 0.76, 0.90, 1.0),
        "emission_strength": 2.8,
        "double_sided": False,
    },
}

_SCENE_MATS: dict[str, bpy.types.Material] = {}
_USE_BOX_BEVELS: bool = True


def clear_scene(arch: bool = False):
    global _USE_BOX_BEVELS
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _SCENE_MATS.clear()
    _USE_BOX_BEVELS = not arch


def _set_bsdf(bsdf, name: str, val):
    if name in bsdf.inputs:
        bsdf.inputs[name].default_value = val


def get_mat(name: str) -> bpy.types.Material:
    """Return cached exact-named Principled BSDF material wired with VertexColor -> Base Color."""
    if name in _SCENE_MATS:
        return _SCENE_MATS[name]
    if name not in MAT_DEFS:
        raise ValueError(f"Unknown shared PBR material: {name}")
    cfg = MAT_DEFS[name]
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    mat.use_backface_culling = not cfg.get("double_sided", False)

    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    # Wire VertexColor ('Col') multiplied with base_color so Blender 4.0 ALWAYS exports COLOR_0
    vc = nt.nodes.new("ShaderNodeVertexColor")
    vc.layer_name = "Col"
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs["Factor"].default_value = 1.0
    mix.inputs[7].default_value = cfg["color"]
    nt.links.new(vc.outputs["Color"], mix.inputs[6])
    nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])

    _set_bsdf(bsdf, "Metallic", cfg["metallic"])
    _set_bsdf(bsdf, "Roughness", cfg["roughness"])
    em = cfg.get("emission", (0.0, 0.0, 0.0, 1.0))
    em_s = cfg.get("emission_strength", 0.0)
    _set_bsdf(bsdf, "Emission Color", em)
    _set_bsdf(bsdf, "Emission", em)
    _set_bsdf(bsdf, "Emission Strength", em_s)

    _SCENE_MATS[name] = mat
    return mat


def lin_to_srgb(c: float) -> float:
    c = max(0.0, min(1.0, c))
    if c <= 0.0031308:
        return 12.92 * c
    return 1.055 * (c ** (1.0 / 2.4)) - 0.055


def smoothstep(edge0: float, edge1: float, x: float) -> float:
    if edge1 == edge0:
        return 1.0 if x >= edge1 else 0.0
    t = max(0.0, min(1.0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def clamp(v: float, lo: float, hi: float) -> float:
    return lo if v < lo else (hi if v > hi else v)


def finalize_mesh(
    obj: bpy.types.Object,
    uv_scale: float = 0.28,
    smooth: bool = True,
    ground_ao: bool = True,
    ao_min: float = 0.48,
    tint=(1.0, 1.0, 1.0),
    z_offset: float = 0.0,
    recalc_normals: bool = True,
    per_vert_tints: dict[int, tuple[float, float, float]] | None = None,
    recess_zones: list[tuple[float, float, float, float, float, float, float]] | None = None,
):
    """
    Projects consistent world-meter triplanar UVs and bakes linear Vertex Color AO (COLOR_0):
    - Ground contact darkening (z < 0.70m -> ~0.50)
    - Overhang / underside darkening (n.z < -0.25 -> ~0.58)
    - Local bmesh geometric concavity crevice darkening
    - Subtle upward ash dusting lift (n.z > 0.55)
    - Optional recess_zones: list of (minx, maxx, miny, maxy, minz, maxz, factor)
    """
    mesh = obj.data
    bm = bmesh.new()
    bm.from_mesh(mesh)
    if recalc_normals and len(bm.faces) > 0:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.normal_update()
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    uv_layer = bm.loops.layers.uv.verify()
    col_layer = bm.loops.layers.color.verify()

    loc = obj.location
    # Precompute per-vertex concavity factor from dihedral angles of incident faces
    vert_concavity: list[float] = [1.0] * len(bm.verts)
    for v in bm.verts:
        conc = 0.0
        n_edges = 0
        for e in v.link_edges:
            if len(e.link_faces) == 2:
                f0, f1 = e.link_faces[0], e.link_faces[1]
                # Vector from edge midpoint to f1 center dotted with f0 normal:
                # positive => concave inner corner!
                c1 = f1.calc_center_median()
                mid = (e.verts[0].co + e.verts[1].co) * 0.5
                d = (c1 - mid)
                if d.length_squared > 1e-9:
                    dot_in = d.normalized().dot(f0.normal)
                    if dot_in > 0.12:
                        conc += min(1.0, dot_in)
                n_edges += 1
        if n_edges > 0 and conc > 0.0:
            vert_concavity[v.index] = clamp(1.0 - 0.28 * (conc / max(1, n_edges * 0.55)), 0.62, 1.0)

    # Also compute bounding box for relative height subtle gradient on tall meshes
    if len(bm.verts) > 0:
        min_z = min(v.co.z + loc.z + z_offset for v in bm.verts)
        max_z = max(v.co.z + loc.z + z_offset for v in bm.verts)
        span_z = max(0.25, max_z - min_z)
    else:
        min_z, span_z = 0.0, 1.0

    for face in bm.faces:
        face.smooth = smooth
        fn = face.normal
        ax, ay, az = abs(fn.x), abs(fn.y), abs(fn.z)

        for loop in face.loops:
            v = loop.vert
            co = v.co
            wx = co.x + loc.x
            wy = co.y + loc.y
            wz = co.z + loc.z + z_offset

            # Triplanar world-meter UV projection
            if az >= ax and az >= ay:
                loop[uv_layer].uv = (wx * uv_scale + 0.5, wy * uv_scale + 0.5)
            elif ax >= ay:
                loop[uv_layer].uv = (wy * uv_scale + 0.5, wz * uv_scale + 0.5)
            else:
                loop[uv_layer].uv = (wx * uv_scale + 0.5, wz * uv_scale + 0.5)

            # Use smooth vertex normal for smooth meshes, face normal for flat architecture
            n = v.normal if (smooth and v.normal.length_squared > 1e-6) else fn

            # 1. Ground contact AO
            ao = 1.0
            if ground_ao:
                g_f = smoothstep(0.0, 0.72, max(0.0, wz))
                ao *= ao_min + (1.0 - ao_min) * g_f

            # 2. Underside / overhang darkening vs upward ash dusting
            if n.z < -0.15:
                under = smoothstep(-0.15, -0.85, n.z)
                ao *= 1.0 - 0.36 * under
            elif n.z > 0.45:
                up = smoothstep(0.45, 0.95, n.z)
                ao *= 1.0 + 0.08 * up

            # 3. Geometric crevice concavity
            ao *= vert_concavity[v.index]

            # 4. Gentle vertical ambient gradient for non-ground tall elements
            h_norm = clamp((wz - min_z) / span_z, 0.0, 1.0)
            ao *= 0.90 + 0.12 * h_norm

            # 5. Optional explicit interior / alcove recess zones
            if recess_zones:
                for (x0, x1, y0, y1, z0, z1, fac) in recess_zones:
                    if x0 <= wx <= x1 and y0 <= wy <= y1 and z0 <= wz <= z1:
                        ao *= fac

            # Slight cool shadow shift in crevices, warm-neutral ash dust on tops
            vt = per_vert_tints.get(v.index, tint) if per_vert_tints else tint
            dust = max(0.0, n.z - 0.55) * 0.09
            r = clamp(ao * vt[0] + dust * 0.8, 0.18, 1.0)
            g = clamp(ao * vt[1] + dust * 0.8, 0.18, 1.0)
            b = clamp(ao * vt[2] * (1.03 if ao < 0.72 else 1.0) + dust * 0.85, 0.18, 1.0)

            loop[col_layer] = (lin_to_srgb(r), lin_to_srgb(g), lin_to_srgb(b), 1.0)

    bm.to_mesh(mesh)
    bm.free()
    if len(mesh.color_attributes) > 0:
        mesh.color_attributes.active_color_index = 0
        mesh.color_attributes.render_color_index = 0


def new_mesh_obj(
    name: str,
    bm: bmesh.types.BMesh,
    mat_name: str | list[str],
    location=(0.0, 0.0, 0.0),
    rotation=(0.0, 0.0, 0.0),
    parent: bpy.types.Object | None = None,
    uv_scale: float = 0.28,
    smooth: bool = True,
    ground_ao: bool = True,
    ao_min: float = 0.48,
    tint=(1.0, 1.0, 1.0),
    z_offset: float = 0.0,
    recalc_normals: bool = True,
    per_vert_tints: dict[int, tuple[float, float, float]] | None = None,
    recess_zones=None,
) -> bpy.types.Object:
    mesh = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = location
    obj.rotation_euler = rotation
    if parent is not None:
        obj.parent = parent

    if isinstance(mat_name, (list, tuple)):
        for mn in mat_name:
            obj.data.materials.append(get_mat(mn))
    else:
        obj.data.materials.append(get_mat(mat_name))

    finalize_mesh(
        obj,
        uv_scale=uv_scale,
        smooth=smooth,
        ground_ao=ground_ao,
        ao_min=ao_min,
        tint=tint,
        z_offset=z_offset,
        recalc_normals=recalc_normals,
        per_vert_tints=per_vert_tints,
        recess_zones=recess_zones,
    )
    return obj


def add_empty(
    name: str,
    location=(0.0, 0.0, 0.0),
    rotation=(0.0, 0.0, 0.0),
    parent: bpy.types.Object | None = None,
    size: float = 0.1,
) -> bpy.types.Object:
    obj = bpy.data.objects.new(name, None)
    obj.empty_display_size = size
    obj.location = location
    obj.rotation_euler = rotation
    bpy.context.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def export_glb(filename: str, skinned: bool = False):
    path = os.path.join(OUT_DIR, filename)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=False,
        export_normals=True,
        export_colors=True,
        export_materials="EXPORT",
        export_skins=skinned,
        export_def_bones=skinned,
        export_animations=False,
    )
    size_kb = os.path.getsize(path) / 1024.0
    print(f"[GLB] Exported {filename:<36s} {size_kb:6.1f} KB")


# ==============================================================================
# SCULPTURAL BMESH GEOMETRY HELPERS
# ==============================================================================
def _tag_faces(faces, mat_idx: int):
    if mat_idx != 0:
        for f in faces:
            if f.is_valid:
                f.material_index = mat_idx


def add_box_bm(
    bm: bmesh.types.BMesh,
    size=(1.0, 1.0, 1.0),
    loc=(0.0, 0.0, 0.0),
    rot=(0.0, 0.0, 0.0),
    bevel: float = 0.0,
    bevel_segs: int = 1,
    mat_idx: int = 0,
):
    mat = Euler(rot, "XYZ").to_matrix().to_4x4()
    mat.translation = Vector(loc)
    ret = bmesh.ops.create_cube(bm, size=1.0)
    verts = ret["verts"]
    for v in verts:
        v.co.x *= size[0]
        v.co.y *= size[1]
        v.co.z *= size[2]
        v.co = mat @ v.co
    if bevel > 0.0 and _USE_BOX_BEVELS:
        edges = list({e for v in verts for e in v.link_edges})
        bev = bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=bevel_segs, affect="EDGES")
        verts = [v for v in (set(verts) | set(bev.get("verts", []))) if v.is_valid]
    faces = list({f for v in verts for f in v.link_faces if f.is_valid})
    _tag_faces(faces, mat_idx)
    return verts


def add_cylinder_bm(
    bm: bmesh.types.BMesh,
    r1: float,
    r2: float,
    depth: float,
    segs: int = 12,
    loc=(0.0, 0.0, 0.0),
    rot=(0.0, 0.0, 0.0),
    cap: bool = True,
    mat_idx: int = 0,
):
    mat = Euler(rot, "XYZ").to_matrix().to_4x4()
    mat.translation = Vector(loc)
    ret = bmesh.ops.create_cone(
        bm,
        cap_ends=cap,
        cap_tris=False,
        segments=segs,
        radius1=r1,
        radius2=r2,
        depth=depth,
        matrix=mat,
    )
    verts = ret["verts"]
    faces = list({f for v in verts for f in v.link_faces})
    _tag_faces(faces, mat_idx)
    return verts


def add_sphere_bm(
    bm: bmesh.types.BMesh,
    radius: float = 1.0,
    scale=(1.0, 1.0, 1.0),
    loc=(0.0, 0.0, 0.0),
    rot=(0.0, 0.0, 0.0),
    segs: int = 14,
    rings: int = 8,
    mat_idx: int = 0,
):
    mat = Euler(rot, "XYZ").to_matrix().to_4x4()
    mat.translation = Vector(loc)
    ret = bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=radius)
    verts = ret["verts"]
    for v in verts:
        v.co.x *= scale[0]
        v.co.y *= scale[1]
        v.co.z *= scale[2]
        v.co = mat @ v.co
    faces = list({f for v in verts for f in v.link_faces})
    _tag_faces(faces, mat_idx)
    return verts


def add_prism_bm(
    bm: bmesh.types.BMesh,
    profile_2d: list[tuple[float, float]],
    depth: float,
    axis: str = "X",
    loc=(0.0, 0.0, 0.0),
    rot=(0.0, 0.0, 0.0),
    mat_idx: int = 0,
):
    """
    Extrude a 2D polygon profile along axis ('X', 'Y', or 'Z'), centered at 0 along that axis.
    - axis='X': profile is (Y, Z), extruded along X in [-depth/2, +depth/2]
    - axis='Y': profile is (X, Z), extruded along Y in [-depth/2, +depth/2]
    - axis='Z': profile is (X, Y), extruded along Z in [-depth/2, +depth/2]
    """
    mat = Euler(rot, "XYZ").to_matrix().to_4x4()
    mat.translation = Vector(loc)
    half = depth * 0.5
    v_a = []
    v_b = []
    for u, w in profile_2d:
        if axis == "X":
            pa = Vector((-half, u, w))
            pb = Vector((+half, u, w))
        elif axis == "Y":
            pa = Vector((u, -half, w))
            pb = Vector((u, +half, w))
        else:
            pa = Vector((u, w, -half))
            pb = Vector((u, w, +half))
        v_a.append(bm.verts.new(mat @ pa))
        v_b.append(bm.verts.new(mat @ pb))

    n = len(profile_2d)
    created_faces = []
    try:
        created_faces.append(bm.faces.new(list(reversed(v_a))))
    except ValueError:
        pass
    try:
        created_faces.append(bm.faces.new(v_b))
    except ValueError:
        pass
    for i in range(n):
        j = (i + 1) % n
        try:
            created_faces.append(bm.faces.new([v_a[i], v_a[j], v_b[j], v_b[i]]))
        except ValueError:
            pass
    _tag_faces(created_faces, mat_idx)
    return v_a + v_b


def add_loft_rings_bm(
    bm: bmesh.types.BMesh,
    rings_pts: list[list[Vector]],
    cap_start: bool = True,
    cap_end: bool = True,
    closed_u: bool = True,
    mat_idx: int = 0,
):
    """Bridge a sequence of equal-length 3D vertex rings into a smooth sculpted shell."""
    n_rings = len(rings_pts)
    n_seg = len(rings_pts[0])
    ring_verts: list[list[bmesh.types.BMVert]] = []
    all_verts = []
    for ring in rings_pts:
        rv = [bm.verts.new(p) for p in ring]
        ring_verts.append(rv)
        all_verts.extend(rv)

    created_faces = []
    for r in range(n_rings - 1):
        r0 = ring_verts[r]
        r1 = ring_verts[r + 1]
        count = n_seg if closed_u else (n_seg - 1)
        for i in range(count):
            j = (i + 1) % n_seg
            try:
                created_faces.append(bm.faces.new([r0[i], r0[j], r1[j], r1[i]]))
            except ValueError:
                pass
    if cap_start and closed_u and n_seg >= 3:
        try:
            created_faces.append(bm.faces.new(list(reversed(ring_verts[0]))))
        except ValueError:
            pass
    if cap_end and closed_u and n_seg >= 3:
        try:
            created_faces.append(bm.faces.new(ring_verts[-1]))
        except ValueError:
            pass
    _tag_faces(created_faces, mat_idx)
    return all_verts


def add_elliptical_loft_bm(
    bm: bmesh.types.BMesh,
    specs: list[tuple[float, float, float, float, float]],
    segs: int = 12,
    cap_start: bool = True,
    cap_end: bool = True,
    mat_idx: int = 0,
    squircle: float = 0.0,
):
    """
    Create a sculpted vertical loft from specs = [(cx, cy, z, rx, ry), ...].
    squircle in [0, 1] blends ellipse toward rounded rectangle for tactical torsos/helmets.
    """
    rings = []
    for (cx, cy, z, rx, ry) in specs:
        ring = []
        for i in range(segs):
            a = (i / segs) * math.tau
            ca, sa = math.cos(a), math.sin(a)
            if squircle > 0.0:
                p = 1.0 - 0.35 * squircle
                ca = math.copysign(abs(ca) ** p, ca)
                sa = math.copysign(abs(sa) ** p, sa)
            ring.append(Vector((cx + ca * rx, cy + sa * ry, z)))
        rings.append(ring)
    return add_loft_rings_bm(bm, rings, cap_start=cap_start, cap_end=cap_end, mat_idx=mat_idx)


def add_tube_path_bm(
    bm: bmesh.types.BMesh,
    points: list[Vector],
    radii: list[float],
    segs: int = 8,
    cap_start: bool = True,
    cap_end: bool = True,
    mat_idx: int = 0,
):
    """Sweep a tapered circular cross-section along an arbitrary 3D polyline."""
    rings = []
    n = len(points)
    prev_up = Vector((0.0, 0.0, 1.0))
    for i, pt in enumerate(points):
        if i == 0:
            tan = (points[1] - points[0]).normalized()
        elif i == n - 1:
            tan = (points[-1] - points[-2]).normalized()
        else:
            t1 = (points[i] - points[i - 1]).normalized()
            t2 = (points[i + 1] - points[i]).normalized()
            tan = (t1 + t2)
            tan = tan.normalized() if tan.length_squared > 1e-6 else t2

        if abs(tan.dot(prev_up)) > 0.96:
            ref = Vector((1.0, 0.0, 0.0)) if abs(tan.x) < 0.9 else Vector((0.0, 1.0, 0.0))
        else:
            ref = prev_up
        side = tan.cross(ref).normalized()
        up = side.cross(tan).normalized()
        prev_up = up

        rad = radii[i]
        ring = []
        for s in range(segs):
            ang = (s / segs) * math.tau
            ring.append(pt + side * (math.cos(ang) * rad) + up * (math.sin(ang) * rad))
        rings.append(ring)
    return add_loft_rings_bm(bm, rings, cap_start=cap_start, cap_end=cap_end, mat_idx=mat_idx)


def add_gothic_arch_bm(
    bm: bmesh.types.BMesh,
    span: float,
    rise: float,
    rib_w: float,
    rib_d: float,
    loc=(0.0, 0.0, 0.0),
    rot=(0.0, 0.0, 0.0),
    segs_half: int = 7,
    mat_idx: int = 0,
):
    """
    Build a pointed Gothic stone arch spanning [-span/2, +span/2] in local X,
    springing from z=0 up to pointed apex z=rise, extruded along Y by rib_d.
    """
    mat = Euler(rot, "XYZ").to_matrix().to_4x4()
    mat.translation = Vector(loc)
    half = span * 0.5
    # Left & right pointed arcs
    all_v = []
    for side in (-1.0, 1.0):
        pts = []
        for k in range(segs_half + 1):
            t = k / segs_half
            # Pointed Gothic profile: horizontal eases in, vertical rises steeply
            ang = t * (math.pi * 0.44)
            x = side * half * (1.0 - math.sin(ang) / math.sin(math.pi * 0.44))
            z = rise * math.sin(t * math.pi * 0.5) ** 0.82
            pts.append(Vector((x, 0.0, z)))
        # Build rectangular stone rib segments along the curve
        rings = []
        for k, pt in enumerate(pts):
            if k == 0:
                tan = (pts[1] - pts[0]).normalized()
            elif k == len(pts) - 1:
                tan = (pts[-1] - pts[-2]).normalized()
            else:
                tan = (pts[k + 1] - pts[k - 1]).normalized()
            # Outward normal in XZ plane
            out_n = Vector((side * abs(tan.z), 0.0, abs(tan.x))).normalized()
            if k == len(pts) - 1:
                out_n = Vector((0.0, 0.0, 1.0))
            p_in = pt - out_n * (rib_w * 0.5)
            p_out = pt + out_n * (rib_w * 0.5)
            hd = rib_d * 0.5
            ring = [
                mat @ Vector((p_in.x, -hd, p_in.z)),
                mat @ Vector((p_out.x, -hd, p_out.z)),
                mat @ Vector((p_out.x, +hd, p_out.z)),
                mat @ Vector((p_in.x, +hd, p_in.z)),
            ]
            rings.append(ring)
        all_v.extend(add_loft_rings_bm(bm, rings, cap_start=True, cap_end=True, mat_idx=mat_idx))
    return all_v


# ==============================================================================
# 24-BONE IDENTITY-REST-FRAME HUMANOID SKELETON FRAMEWORK (Contract #9)
# glTF (gx, gy, gz) <-> Blender (gx, -gz, gy); +X=Left, -X=Right, -Y=Fwd, +Z=Up
# ==============================================================================
HUMANOID_BONES = [
    # (name, parent, (gx, gy, gz))
    ("Rig_Root", None, (0.0, 0.0, 0.0)),
    ("Pelvis", "Rig_Root", (0.0, 0.95, 0.0)),
    ("Spine", "Pelvis", (0.0, 1.07, 0.0)),
    ("Chest", "Spine", (0.0, 1.24, 0.0)),
    ("Neck", "Chest", (0.0, 1.47, 0.01)),
    ("Head", "Neck", (0.0, 1.56, 0.02)),
    ("Backpack_Bone", "Chest", (0.0, 1.30, -0.17)),
    ("Shoulder_R", "Chest", (-0.15, 1.41, 0.0)),
    ("UpperArm_R", "Shoulder_R", (-0.21, 1.40, 0.0)),
    ("Forearm_R", "UpperArm_R", (-0.21, 1.12, 0.0)),
    ("Hand_R", "Forearm_R", (-0.21, 0.86, 0.0)),
    ("Shoulder_L", "Chest", (0.15, 1.41, 0.0)),
    ("UpperArm_L", "Shoulder_L", (0.21, 1.40, 0.0)),
    ("Forearm_L", "UpperArm_L", (0.21, 1.12, 0.0)),
    ("Hand_L", "Forearm_L", (0.21, 0.86, 0.0)),
    ("Thigh_R", "Pelvis", (-0.105, 0.91, 0.0)),
    ("Shin_R", "Thigh_R", (-0.105, 0.48, 0.0)),
    ("Foot_R", "Shin_R", (-0.105, 0.08, 0.02)),
    ("Thigh_L", "Pelvis", (0.105, 0.91, 0.0)),
    ("Shin_L", "Thigh_L", (0.105, 0.48, 0.0)),
    ("Foot_L", "Shin_L", (0.105, 0.08, 0.02)),
    ("CoatTail_B", "Pelvis", (0.0, 0.90, -0.14)),
    ("CoatTail_R", "Pelvis", (-0.17, 0.90, -0.02)),
    ("CoatTail_L", "Pelvis", (0.17, 0.90, -0.02)),
]


def gltf_to_blender(gx: float, gy: float, gz: float) -> Vector:
    return Vector((gx, -gz, gy))


def create_humanoid_armature(name: str = "Humanoid_Armature", scale_x: float = 1.0, scale_y: float = 1.0) -> bpy.types.Object:
    """Create the exact 24-bone Identity-Rest-Frame armature verified for Blender 4.0.2 glTF export."""
    arm_data = bpy.data.armatures.new(name)
    arm_obj = bpy.data.objects.new(name, arm_data)
    bpy.context.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")

    created: dict[str, bpy.types.EditBone] = {}
    for bname, pname, (gx, gy, gz) in HUMANOID_BONES:
        eb = arm_data.edit_bones.new(bname)
        # Keep exact canonical glTF joint coordinates for Rig_Root..Foot/CoatTail
        bx = gx * (scale_x if bname not in ("Rig_Root", "Pelvis", "Spine", "Chest", "Neck", "Head") else 1.0)
        bz = gy * (scale_y if bname != "Rig_Root" else 1.0)
        by = -gz
        eb.head = Vector((bx, by, bz))
        eb.tail = eb.head + Vector((0.0, 0.0, 0.12))
        eb.use_connect = False
        eb.use_deform = True
        eb.align_roll(Vector((0.0, -1.0, 0.0)))
        if pname is not None:
            eb.parent = created[pname]
        created[bname] = eb

    bpy.ops.object.mode_set(mode="OBJECT")
    return arm_obj


def cosine_blend(z: float, z0: float, z1: float) -> float:
    """Smooth 0 -> 1 cosine transition as z moves from z0 to z1."""
    if z1 == z0:
        return 1.0 if z >= z1 else 0.0
    t = clamp((z - z0) / (z1 - z0), 0.0, 1.0)
    return 0.5 - 0.5 * math.cos(t * math.pi)


class SkinnedMeshBuilder:
    """Accumulates sculpted multi-material anatomical parts with exact smooth cosine bone weights."""

    def __init__(self, mat_names: list[str]):
        self.bm = bmesh.new()
        self.mat_names = mat_names
        # Map BMVert -> dict[bone_name, weight]
        self.weights: dict[bmesh.types.BMVert, dict[str, float]] = {}
        # Map BMVert -> (r, g, b) tint
        self.tints: dict[bmesh.types.BMVert, tuple[float, float, float]] = {}

    def assign_rigid(self, verts, bone: str, tint=(1.0, 1.0, 1.0)):
        for v in verts:
            self.weights[v] = {bone: 1.0}
            self.tints[v] = tint

    def assign_vertical_chain(self, verts, stops: list[tuple[float, str]], blend_half: float = 0.055, tint=(1.0, 1.0, 1.0)):
        """
        Assign smooth cosine-blended weights along Z across an ordered list of (z_center, bone_name).
        stops must be sorted ascending by z_center.
        """
        for v in verts:
            z = v.co.z
            wmap: dict[str, float] = {}
            if len(stops) == 1:
                wmap[stops[0][1]] = 1.0
            else:
                # Find interval
                if z <= stops[0][0]:
                    wmap[stops[0][1]] = 1.0
                elif z >= stops[-1][0]:
                    wmap[stops[-1][1]] = 1.0
                else:
                    for i in range(len(stops) - 1):
                        za, ba = stops[i]
                        zb, bb = stops[i + 1]
                        if za <= z <= zb:
                            mid = 0.5 * (za + zb)
                            # Blend around midpoint +/- blend_half
                            bh = min(blend_half, 0.45 * (zb - za))
                            t = cosine_blend(z, mid - bh, mid + bh)
                            if 1.0 - t > 1e-4:
                                wmap[ba] = 1.0 - t
                            if t > 1e-4:
                                wmap[bb] = t
                            break
            self.weights[v] = wmap
            self.tints[v] = tint

    def assign_custom(self, verts, fn, tint=(1.0, 1.0, 1.0)):
        for v in verts:
            raw = fn(v.co)
            tot = sum(raw.values())
            if tot > 1e-6:
                self.weights[v] = {k: val / tot for k, val in raw.items() if val > 1e-4}
            else:
                self.weights[v] = {"Pelvis": 1.0}
            self.tints[v] = tint

    def build_object(
        self,
        name: str,
        arm_obj: bpy.types.Object,
        uv_scale: float = 0.9,
        smooth: bool = True,
        ground_ao: bool = True,
        ao_min: float = 0.58,
    ) -> bpy.types.Object:
        self.bm.verts.ensure_lookup_table()
        # Capture weights & tints by integer index before to_mesh
        idx_weights: list[dict[str, float]] = []
        idx_tints: dict[int, tuple[float, float, float]] = {}
        for i, v in enumerate(self.bm.verts):
            idx_weights.append(self.weights.get(v, {"Pelvis": 1.0}))
            if v in self.tints:
                idx_tints[i] = self.tints[v]

        obj = new_mesh_obj(
            name,
            self.bm,
            self.mat_names,
            parent=arm_obj,
            uv_scale=uv_scale,
            smooth=smooth,
            ground_ao=ground_ao,
            ao_min=ao_min,
            recalc_normals=True,
            per_vert_tints=idx_tints,
        )

        # Create vertex groups for all 24 bones
        vgs: dict[str, bpy.types.VertexGroup] = {}
        for bname, _, _ in HUMANOID_BONES:
            vgs[bname] = obj.vertex_groups.new(name=bname)

        for vi, wmap in enumerate(idx_weights):
            for bname, w in wmap.items():
                if w > 1e-4 and bname in vgs:
                    vgs[bname].add([vi], w, "REPLACE")

        mod = obj.modifiers.new("Armature", "ARMATURE")
        mod.object = arm_obj
        return obj


# ==============================================================================
# PART 2: HERO & ENTERABLE ARCHITECTURAL KITS (7 + 1 Compat Alias)
# ==============================================================================

def _add_rebar_cluster(bm, origins: list[tuple[float, float, float]], direction: Vector, length: float = 1.1, seed: int = 1):
    rng = random.Random(seed)
    d = direction.normalized()
    for (ox, oy, oz) in origins:
        p0 = Vector((ox, oy, oz))
        mid = p0 + d * (length * 0.55) + Vector((rng.uniform(-0.12, 0.12), rng.uniform(-0.12, 0.12), rng.uniform(-0.18, 0.08)))
        p2 = p0 + d * (length * rng.uniform(0.8, 1.25)) + Vector((rng.uniform(-0.22, 0.22), rng.uniform(-0.22, 0.22), rng.uniform(-0.32, 0.05)))
        add_tube_path_bm(bm, [p0, mid, p2], [0.022, 0.020, 0.018], segs=5)


# ------------------------------------------------------------------------------
# 1. BUILDING STOREFRONT ENTERABLE (14 x 10 x 14m)
#    Open ground floor: 4.2m front (-Y), 2.4m rear (+Y), 2.8m side breach (-X)
#    Solid y=3.8m ceiling slab, 2 upper stories w/ recessed pbr_window_facade,
#    exterior fire escape (+X) & rooftop HVAC
# ------------------------------------------------------------------------------
def build_building_storefront_enterable():
    clear_scene(arch=True)
    W, D = 14.0, 10.0
    hw, hd = W * 0.5, D * 0.5
    wall_t = 0.55

    # --- Structural Concrete: floor slab, columns, ceiling slab, cornice bands, parapet, interior counter ---
    bm_c = bmesh.new()
    # Ground floor slab (flush low threshold so walking in is seamless)
    add_box_bm(bm_c, size=(W - 0.1, D - 0.1, 0.08), loc=(0, 0, 0.04))
    # Solid Ceiling Slab at Z = 3.8m (blocks TriPod LOS & heat-rays)
    add_box_bm(bm_c, size=(W + 0.35, D + 0.35, 0.50), loc=(0, 0, 3.85), bevel=0.05)
    # Upper floor belt cornices & roof slab
    add_box_bm(bm_c, size=(W + 0.30, D + 0.30, 0.42), loc=(0, 0, 8.25), bevel=0.04)
    add_box_bm(bm_c, size=(W + 0.45, D + 0.45, 0.52), loc=(0, 0, 12.65), bevel=0.05)

    # Corner & storefront structural concrete piers (full height)
    for sx in (-hw + 0.45, hw - 0.45):
        for sy in (-hd + 0.45, hd - 0.45):
            add_box_bm(bm_c, size=(0.92, 0.92, 12.7), loc=(sx, sy, 6.35), bevel=0.04)
    # Front storefront door jamb piers (X = +/- 2.45 -> 4.2m clear opening [-2.1, +2.1])
    for sx in (-2.48, 2.48):
        add_box_bm(bm_c, size=(0.76, 0.72, 3.65), loc=(sx, -hd + 0.36, 1.825), bevel=0.03)
    # Front lintel beam above storefront opening & display windows
    add_box_bm(bm_c, size=(W - 0.6, 0.75, 0.65), loc=(0, -hd + 0.36, 3.35), bevel=0.03)
    # Front low storefront display kick-walls (left & right of 4.2m entrance)
    for sx in (-4.65, 4.65):
        add_box_bm(bm_c, size=(3.8, 0.55, 0.92), loc=(sx, -hd + 0.32, 0.46), bevel=0.03)
    # Interior structural columns (cover inside shop!)
    add_box_bm(bm_c, size=(0.68, 0.68, 3.65), loc=(-3.4, 0.2, 1.825), bevel=0.03)
    add_box_bm(bm_c, size=(0.68, 0.68, 3.65), loc=(3.4, -0.4, 1.825), bevel=0.03)
    # Interior L-shaped ruined shop counter (crouch cover, height 1.12m)
    add_box_bm(bm_c, size=(3.6, 0.72, 1.12), loc=(3.2, 2.2, 0.56), bevel=0.04)
    add_box_bm(bm_c, size=(0.72, 1.8, 1.12), loc=(1.75, 3.1, 0.56), bevel=0.04)
    # Shattered rooftop parapet (jagged urban ruin silhouette up to Z=14.0m)
    add_box_bm(bm_c, size=(5.6, 0.48, 1.25), loc=(-4.1, -hd + 0.25, 13.45), rot=(0, 0.04, 0), bevel=0.04)
    add_box_bm(bm_c, size=(4.4, 0.48, 0.95), loc=(4.6, -hd + 0.25, 13.30), rot=(0, -0.06, 0), bevel=0.04)
    add_box_bm(bm_c, size=(8.2, 0.48, 1.10), loc=(2.4, hd - 0.25, 13.38), bevel=0.04)
    add_box_bm(bm_c, size=(0.48, 6.4, 1.15), loc=(-hw + 0.25, -1.6, 13.40), bevel=0.04)
    add_box_bm(bm_c, size=(0.48, 8.8, 0.95), loc=(hw - 0.25, 0.4, 13.30), bevel=0.04)
    # Upper window sills & lintels (deep 3D shadow relief)
    for fz in (4.95, 9.35):
        for wx in (-4.4, 0.0, 4.4):
            add_box_bm(bm_c, size=(2.65, 0.42, 0.22), loc=(wx, -hd - 0.05, fz), bevel=0.02)
            add_box_bm(bm_c, size=(2.65, 0.36, 0.26), loc=(wx, -hd - 0.02, fz + 2.35), bevel=0.02)
            add_box_bm(bm_c, size=(2.65, 0.42, 0.22), loc=(wx, hd + 0.05, fz), bevel=0.02)
            add_box_bm(bm_c, size=(2.65, 0.36, 0.26), loc=(wx, hd + 0.02, fz + 2.35), bevel=0.02)
        for wy in (-2.2, 2.2):
            for side_x in (-hw - 0.04, hw + 0.04):
                add_box_bm(bm_c, size=(0.38, 2.45, 0.22), loc=(side_x, wy, fz), bevel=0.02)
                add_box_bm(bm_c, size=(0.34, 2.45, 0.24), loc=(side_x, wy, fz + 2.35), bevel=0.02)
    # Blasted concrete debris flanking -X side breach
    add_box_bm(bm_c, size=(0.75, 0.9, 0.55), loc=(-hw - 0.25, -1.75, 0.38), rot=(0.12, 0.14, 0.4), bevel=0.04)
    add_box_bm(bm_c, size=(0.65, 0.7, 0.42), loc=(-hw + 0.4, 1.7, 0.28), rot=(-0.08, 0.12, -0.35), bevel=0.04)

    recess = [(-6.4, 6.4, -4.4, 4.4, 0.0, 3.85, 0.74)]
    new_mesh_obj("Storefront_Concrete", bm_c, "pbr_concrete", smooth=False, recess_zones=recess)

    # --- Brick Ruin Walls (ground walls with openings + upper story masonry piers) ---
    bm_b = bmesh.new()
    # Rear ground wall (+Y = +5.0) with 2.4m wide central alley door (X in [-1.2, +1.2], Z < 3.0)
    add_box_bm(bm_b, size=(5.3, wall_t, 3.65), loc=(-4.15, hd - 0.28, 1.825))
    add_box_bm(bm_b, size=(5.3, wall_t, 3.65), loc=(4.15, hd - 0.28, 1.825))
    add_box_bm(bm_b, size=(2.5, wall_t, 0.72), loc=(0.0, hd - 0.28, 3.30))
    # Left ground wall (-X = -7.0) with 2.8m blasted side breach (Y in [-1.4, +1.4], Z < 3.05)
    add_box_bm(bm_b, size=(wall_t, 3.25, 3.65), loc=(-hw + 0.28, -3.22, 1.825))
    add_box_bm(bm_b, size=(wall_t, 3.25, 3.65), loc=(-hw + 0.28, 3.22, 1.825))
    add_box_bm(bm_b, size=(wall_t, 2.9, 0.62), loc=(-hw + 0.28, 0.0, 3.38))
    # Right ground wall (+X = +7.0) solid
    add_box_bm(bm_b, size=(wall_t, D - 0.9, 3.65), loc=(hw - 0.28, 0.0, 1.825))

    # Upper 2 stories masonry piers between recessed windows (front/rear + sides)
    for fz in (4.10, 8.45):
        fh = 4.05
        # Spandrel bands below/above windows
        add_box_bm(bm_b, size=(W - 0.7, wall_t, 0.85), loc=(0, -hd + 0.28, fz + 0.42))
        add_box_bm(bm_b, size=(W - 0.7, wall_t, 0.85), loc=(0, -hd + 0.28, fz + 3.62))
        add_box_bm(bm_b, size=(W - 0.7, wall_t, 0.85), loc=(0, hd - 0.28, fz + 0.42))
        add_box_bm(bm_b, size=(W - 0.7, wall_t, 0.85), loc=(0, hd - 0.28, fz + 3.62))
        # Vertical piers front & rear (leaving 2.4m wide window bays at X = -4.4, 0, +4.4)
        for px in (-6.15, -2.2, 2.2, 6.15):
            pw = 1.15 if abs(px) > 5 else 2.0
            add_box_bm(bm_b, size=(pw, wall_t, fh), loc=(px, -hd + 0.28, fz + fh * 0.5))
            add_box_bm(bm_b, size=(pw, wall_t, fh), loc=(px, hd - 0.28, fz + fh * 0.5))
        # Side upper walls with 2 window bays at Y = -2.2, +2.2
        for sx in (-hw + 0.28, hw - 0.28):
            add_box_bm(bm_b, size=(wall_t, D - 0.7, 0.85), loc=(sx, 0, fz + 0.42))
            add_box_bm(bm_b, size=(wall_t, D - 0.7, 0.85), loc=(sx, 0, fz + 3.62))
            for py, pd in ((-4.15, 1.3), (0.0, 2.0), (4.15, 1.3)):
                add_box_bm(bm_b, size=(wall_t, pd, fh), loc=(sx, py, fz + fh * 0.5))
    new_mesh_obj("Storefront_Brick", bm_b, "pbr_brick_ruin", smooth=False, recess_zones=recess)

    # --- Recessed Upper Story Window Facade (solid opaque dark interior shell recessed 0.4m) ---
    bm_w = bmesh.new()
    add_box_bm(bm_w, size=(W - 1.15, D - 1.15, 8.2), loc=(0, 0, 8.3))
    new_mesh_obj("Storefront_Windows", bm_w, "pbr_window_facade", smooth=False, ground_ao=False, tint=(0.85, 0.88, 0.92))

    # --- Rusted Metal: Awning, Fire Escape (+X), Rooftop HVAC, Breach Rebar, Broken Shop Mullions ---
    bm_m = bmesh.new()
    # Front steel storefront awning overhang (Z=3.55m, extends 1.15m forward)
    add_box_bm(bm_m, size=(12.6, 1.25, 0.14), loc=(0, -hd - 0.55, 3.50), rot=(0.14, 0, 0), bevel=0.02)
    for ax in (-5.8, -2.5, 2.5, 5.8):
        add_cylinder_bm(bm_m, 0.03, 0.03, 1.4, segs=6, loc=(ax, -hd - 0.52, 4.02), rot=(0.95, 0, 0))
    # Shattered ground display window steel mullions
    for sx in (-5.4, -3.9, 3.9, 5.4):
        add_box_bm(bm_m, size=(0.07, 0.09, 2.15), loc=(sx, -hd + 0.34, 2.0))
    # Exterior zig-zag fire escape on +X wall (starts at Z=4.0m, above head height!)
    for fz in (4.15, 8.35):
        add_box_bm(bm_m, size=(1.05, 4.2, 0.08), loc=(hw + 0.52, 0.0, fz))
        # Guardrails
        add_box_bm(bm_m, size=(0.05, 4.2, 0.05), loc=(hw + 1.02, 0.0, fz + 0.95))
        for ry in (-2.0, -0.65, 0.65, 2.0):
            add_box_bm(bm_m, size=(0.05, 0.05, 0.98), loc=(hw + 1.02, ry, fz + 0.48))
        for by in (-1.9, 1.9):
            add_box_bm(bm_m, size=(1.05, 0.06, 0.06), loc=(hw + 0.52, by, fz + 0.95))
    # Diagonal fire escape stair stringer between Z=4.15 and Z=8.35
    add_box_bm(bm_m, size=(0.65, 4.8, 0.12), loc=(hw + 0.52, 0.0, 6.25), rot=(0.92, 0, 0))
    # Drop ladder hanging down to Z=2.7m
    for ly in (-1.75, -1.35):
        add_cylinder_bm(bm_m, 0.025, 0.025, 2.2, segs=6, loc=(hw + 0.95, ly, 3.8))
    # Rooftop HVAC machinery & exhaust ducts
    add_box_bm(bm_m, size=(2.6, 1.9, 1.35), loc=(-2.2, 1.2, 13.55), bevel=0.05)
    add_box_bm(bm_m, size=(1.5, 1.4, 1.05), loc=(2.4, -1.0, 13.40), bevel=0.04)
    add_cylinder_bm(bm_m, 0.35, 0.35, 1.2, segs=10, loc=(-2.2, 1.2, 14.35))
    add_box_bm(bm_m, size=(3.8, 0.42, 0.38), loc=(0.1, 1.2, 13.25))
    # Breach rebar spikes on -X wall opening
    _add_rebar_cluster(
        bm_m,
        [(-hw + 0.25, -1.45, 0.9), (-hw + 0.25, -1.45, 2.1), (-hw + 0.25, 1.45, 1.3), (-hw + 0.25, 1.45, 2.4)],
        Vector((0.0, 1.0, -0.15)),
        length=0.65,
        seed=11,
    )
    new_mesh_obj("Storefront_Metal", bm_m, "pbr_rusted_metal", smooth=False, uv_scale=0.5)

    export_glb("building_storefront_enterable.glb")


# ------------------------------------------------------------------------------
# 2. BUILDING APARTMENT SHELL (14 x 12 x 22m)
#    Covered front ground arcade, recessed balconies, blasted upper corner w/ rebar
# ------------------------------------------------------------------------------
def build_building_apartment_shell():
    clear_scene(arch=True)
    W, D = 14.0, 12.0
    hw, hd = W * 0.5, D * 0.5

    bm_c = bmesh.new()
    # Covered ground arcade columns along front (-Y = -5.55)
    for cx in (-6.4, -2.15, 2.15, 6.4):
        add_box_bm(bm_c, size=(0.95, 0.95, 4.3), loc=(cx, -hd + 0.52, 2.15), bevel=0.05)
    # Recessed ground arcade floor & back lobby wall plinth
    add_box_bm(bm_c, size=(W, D, 0.14), loc=(0, 0, 0.07))
    add_box_bm(bm_c, size=(W - 0.6, 8.8, 4.2), loc=(0, 1.4, 2.1))

    # Floor slabs at Z = 4.2, 7.7, 11.2, 14.7, 18.2 (top 2 cut short at blasted +X/-Y corner!)
    for idx, fz in enumerate((4.2, 7.7, 11.2, 14.7, 18.2)):
        if idx < 3:
            add_box_bm(bm_c, size=(W + 0.3, D + 0.3, 0.45), loc=(0, 0, fz), bevel=0.04)
        else:
            # Blasted upper-right corner (+X, -Y) torn off!
            add_box_bm(bm_c, size=(9.2, D + 0.2, 0.45), loc=(-2.5, 0, fz), bevel=0.04)
            add_box_bm(bm_c, size=(5.2, 6.8, 0.45), loc=(4.5, 2.6, fz), bevel=0.04)
            # Hanging tilted broken concrete slab chunk at blast edge
            add_box_bm(bm_c, size=(2.6, 2.2, 0.35), loc=(3.2, -1.6, fz - 0.55), rot=(0.35, 0.42, -0.2), bevel=0.04)

    # Vertical concrete frame pilasters
    for px in (-6.55, -2.15, 2.15, 6.55):
        h_front = 14.5 if px > 4.0 else 19.6
        add_box_bm(bm_c, size=(0.82, 0.82, h_front), loc=(px, -hd + 0.42, h_front * 0.5), bevel=0.04)
        add_box_bm(bm_c, size=(0.82, 0.82, 19.6), loc=(px, hd - 0.42, 9.8), bevel=0.04)
    for py in (-2.0, 2.0):
        add_box_bm(bm_c, size=(0.82, 0.82, 19.6), loc=(-hw + 0.42, py, 9.8), bevel=0.04)
        h_r = 15.2 if py < 0 else 19.6
        add_box_bm(bm_c, size=(0.82, 0.82, h_r), loc=(hw - 0.42, py, h_r * 0.5), bevel=0.04)

    # Recessed/cantilevered apartment balconies on front & left facade
    for fz in (7.7, 11.2, 14.7):
        add_box_bm(bm_c, size=(3.9, 1.35, 0.22), loc=(-4.35, -hd - 0.52, fz), bevel=0.03)
        add_box_bm(bm_c, size=(3.9, 1.35, 0.22), loc=(0.0, -hd - 0.52, fz), bevel=0.03)
        if fz < 14.0:
            add_box_bm(bm_c, size=(3.9, 1.35, 0.22), loc=(4.35, -hd - 0.52, fz), bevel=0.03)
        add_box_bm(bm_c, size=(1.2, 3.6, 0.22), loc=(-hw - 0.48, 0.0, fz), bevel=0.03)

    # Rooftop shattered parapet + elevator shaft bulkhead reaching Z=22.0m
    add_box_bm(bm_c, size=(4.4, 4.2, 3.6), loc=(-2.2, 2.2, 20.1), bevel=0.05)
    add_box_bm(bm_c, size=(8.6, 0.45, 1.2), loc=(-2.7, -hd + 0.25, 19.0), bevel=0.04)
    add_box_bm(bm_c, size=(13.6, 0.45, 1.3), loc=(0.0, hd - 0.25, 19.05), bevel=0.04)
    add_box_bm(bm_c, size=(0.45, 11.5, 1.1), loc=(-hw + 0.25, 0.0, 18.95), bevel=0.04)
    new_mesh_obj("Apt_Concrete", bm_c, "pbr_concrete", smooth=False, recess_zones=[(-6.2, 6.2, -5.6, -2.9, 0.0, 4.2, 0.65)])

    # Brick infill panels between concrete slabs
    bm_b = bmesh.new()
    for fz in (4.4, 7.9, 11.4, 14.9):
        # Back & left walls intact
        add_box_bm(bm_b, size=(W - 1.2, 0.45, 1.05), loc=(0, hd - 0.25, fz + 0.52))
        add_box_bm(bm_b, size=(0.45, D - 1.2, 1.05), loc=(-hw + 0.25, 0, fz + 0.52))
        if fz < 14.0:
            add_box_bm(bm_b, size=(W - 1.2, 0.45, 1.05), loc=(0, -hd + 0.25, fz + 0.52))
            add_box_bm(bm_b, size=(0.45, D - 1.2, 1.05), loc=(hw - 0.25, 0, fz + 0.52))
        else:
            add_box_bm(bm_b, size=(8.6, 0.45, 1.05), loc=(-2.5, -hd + 0.25, fz + 0.52))
            add_box_bm(bm_b, size=(0.45, 6.4, 1.05), loc=(hw - 0.25, 2.5, fz + 0.52))
    new_mesh_obj("Apt_Brick", bm_b, "pbr_brick_ruin", smooth=False)

    # Recessed dark window core (cut away at blasted corner!)
    bm_w = bmesh.new()
    add_box_bm(bm_w, size=(W - 1.35, D - 1.35, 9.6), loc=(0, 0, 9.0))
    add_box_bm(bm_w, size=(8.4, D - 1.35, 4.6), loc=(-2.2, 0, 16.0))
    add_box_bm(bm_w, size=(4.4, 5.8, 4.6), loc=(4.2, 2.4, 16.0))
    new_mesh_obj("Apt_Windows", bm_w, "pbr_window_facade", smooth=False, ground_ao=False, tint=(0.82, 0.86, 0.90))

    # Rusted metal balcony railings & bristling rebar at blasted upper corner
    bm_m = bmesh.new()
    for fz in (7.7, 11.2, 14.7):
        bx_list = (-4.35, 0.0, 4.35) if fz < 14.0 else (-4.35, 0.0)
        for bx in bx_list:
            add_box_bm(bm_m, size=(3.8, 0.06, 0.06), loc=(bx, -hd - 1.15, fz + 1.0))
            add_box_bm(bm_m, size=(3.8, 0.05, 0.05), loc=(bx, -hd - 1.15, fz + 0.52))
            for rx in (-1.85, -0.6, 0.6, 1.85):
                add_box_bm(bm_m, size=(0.05, 0.05, 1.0), loc=(bx + rx, -hd - 1.15, fz + 0.52))
    _add_rebar_cluster(
        bm_m,
        [(2.0, -3.5, 14.7), (2.0, -2.2, 14.7), (3.4, -0.8, 14.7), (5.0, -0.8, 14.7),
         (2.0, -4.0, 18.2), (2.0, -2.0, 18.2), (4.2, -0.8, 18.2), (6.0, -0.8, 18.2)],
        Vector((0.7, -0.7, -0.25)),
        length=1.45,
        seed=22,
    )
    # Rooftop water tower / radio aerial mast
    add_cylinder_bm(bm_m, 0.05, 0.02, 2.8, segs=6, loc=(-1.2, 2.6, 23.0))
    new_mesh_obj("Apt_Metal", bm_m, "pbr_rusted_metal", smooth=False, uv_scale=0.5)

    export_glb("building_apartment_shell.glb")


# ------------------------------------------------------------------------------
# 3. BUILDING WAREHOUSE ENTERABLE (20 x 14 x 9m)
#    Opposite 5m open roll-up bays (-Y/+Y), side door (-X), pitched corrugated roof
#    with blown skylight trusses + interior steel I-beam portal frames
# ------------------------------------------------------------------------------
def build_building_warehouse_enterable():
    clear_scene(arch=True)
    W, D = 20.0, 14.0
    hw, hd = W * 0.5, D * 0.5
    eave_z, ridge_z = 6.0, 9.0

    # --- Concrete foundation, lower 2.1m dado walls, loading dock bumper & cover blocks ---
    bm_c = bmesh.new()
    # Floor slab
    add_box_bm(bm_c, size=(W - 0.1, D - 0.1, 0.10), loc=(0, 0, 0.05))
    # Front (-Y = -7) & Rear (+Y = +7) dado walls leaving 5.0m open bays X in [-2.5, +2.5]
    for sy in (-hd + 0.25, hd - 0.25):
        add_box_bm(bm_c, size=(7.4, 0.5, 2.15), loc=(-6.25, sy, 1.075), bevel=0.03)
        add_box_bm(bm_c, size=(7.4, 0.5, 2.15), loc=(6.25, sy, 1.075), bevel=0.03)
    # West (-X = -10) dado wall leaving 2.6m side door Y in [-1.3, +1.3]
    add_box_bm(bm_c, size=(0.5, 5.65, 2.15), loc=(-hw + 0.25, -4.15, 1.075), bevel=0.03)
    add_box_bm(bm_c, size=(0.5, 5.65, 2.15), loc=(-hw + 0.25, 4.15, 1.075), bevel=0.03)
    # East (+X = +10) solid dado wall
    add_box_bm(bm_c, size=(0.5, D - 0.2, 2.15), loc=(hw - 0.25, 0.0, 1.075), bevel=0.03)
    # Exterior concrete loading-dock steps/curb at West door & interior concrete pallet cover
    add_box_bm(bm_c, size=(1.1, 3.4, 0.22), loc=(-hw - 0.55, 0.0, 0.11), bevel=0.03)
    add_box_bm(bm_c, size=(2.6, 1.3, 1.15), loc=(6.4, 3.2, 0.58), bevel=0.04)
    add_box_bm(bm_c, size=(1.6, 2.2, 1.15), loc=(-6.6, -2.8, 0.58), bevel=0.04)
    recess = [(-9.5, 9.5, -6.5, 6.5, 0.0, 6.0, 0.78)]
    new_mesh_obj("Warehouse_Concrete", bm_c, "pbr_concrete", smooth=False, recess_zones=recess)

    # --- Corrugated Steel Upper Walls, Half-Open Roll-up Shutters & Pitched Roof Panels ---
    bm_cor = bmesh.new()
    # Front & Rear upper corrugated walls + half-jammed shutters over 5m bays (Z = 4.4..6.0m)
    for sy in (-hd + 0.18, hd - 0.18):
        add_box_bm(bm_cor, size=(7.45, 0.22, 3.9), loc=(-6.25, sy, 4.08))
        add_box_bm(bm_cor, size=(7.45, 0.22, 3.9), loc=(6.25, sy, 4.08))
        add_box_bm(bm_cor, size=(5.2, 0.26, 1.65), loc=(0.0, sy, 5.20))
    # West & East upper corrugated walls + triangular gable peaks!
    add_box_bm(bm_cor, size=(0.22, 5.65, 3.9), loc=(-hw + 0.18, -4.15, 4.08))
    add_box_bm(bm_cor, size=(0.22, 5.65, 3.9), loc=(-hw + 0.18, 4.15, 4.08))
    add_box_bm(bm_cor, size=(0.22, 2.75, 3.15), loc=(-hw + 0.18, 0.0, 4.45))
    add_box_bm(bm_cor, size=(0.22, D - 0.1, 3.9), loc=(hw - 0.18, 0.0, 4.08))
    # Gable triangles on West & East ends (profile in (Y, Z), extruded along X)
    gable_prof = [(-hd, eave_z), (hd, eave_z), (0.0, ridge_z)]
    add_prism_bm(bm_cor, gable_prof, 0.24, axis="X", loc=(-hw + 0.18, 0.0, 0.0))
    add_prism_bm(bm_cor, gable_prof, 0.24, axis="X", loc=(hw - 0.18, 0.0, 0.0))

    # Pitched Corrugated Roof slopes (with 2 blown-out skylight holes in center bays!)
    slope_len = math.hypot(hd + 0.45, ridge_z - eave_z)
    slope_ang = math.atan2(ridge_z - eave_z, hd)
    for side in (-1.0, 1.0):
        # Left & right intact roof bays (X in [-10.3, -2.8] and [+2.8, +10.3])
        for rx, rw in ((-6.6, 7.6), (6.6, 7.6)):
            add_box_bm(
                bm_cor,
                size=(rw, slope_len, 0.16),
                loc=(rx, side * (hd * 0.5 + 0.1), (eave_z + ridge_z) * 0.5),
                rot=(-side * slope_ang, 0, 0),
            )
        # Center bay partial roof (lower half intact, upper skylight blown open for storm shafts!)
        add_box_bm(
            bm_cor,
            size=(5.8, slope_len * 0.52, 0.16),
            loc=(0.0, side * (hd * 0.72), eave_z + (ridge_z - eave_z) * 0.26),
            rot=(-side * slope_ang, 0, 0),
        )
    # West side-door rain canopy
    add_box_bm(bm_cor, size=(1.35, 3.2, 0.12), loc=(-hw - 0.65, 0.0, 3.15), rot=(0, 0.18, 0))
    new_mesh_obj("Warehouse_Corrugated", bm_cor, "pbr_corrugated", smooth=False, recess_zones=recess)

    # --- Steel I-Beam Portal Frames, Roof Trusses, Skylight Purlins & Roll-up Hoods ---
    bm_st = bmesh.new()
    for bx in (-9.6, -4.8, 0.0, 4.8, 9.6):
        # Side steel I-beam columns (skip bx=0.0 so front/rear 5.0m cargo bays stay 100% clear!)
        if abs(bx) > 2.5:
            for sy in (-hd + 0.42, hd - 0.42):
                add_box_bm(bm_st, size=(0.34, 0.40, eave_z), loc=(bx, sy, eave_z * 0.5))
        # Pitched rafters & horizontal tie-truss chord
        add_box_bm(bm_st, size=(0.24, D - 0.6, 0.28), loc=(bx, 0.0, eave_z + 0.05))
        for side in (-1.0, 1.0):
            add_box_bm(
                bm_st,
                size=(0.24, slope_len - 0.4, 0.30),
                loc=(bx, side * hd * 0.5, (eave_z + ridge_z) * 0.5 - 0.1),
                rot=(-side * slope_ang, 0, 0),
            )
            # Truss web struts
            add_box_bm(bm_st, size=(0.14, 0.14, 1.6), loc=(bx, side * 3.1, eave_z + 0.85))
        add_box_bm(bm_st, size=(0.18, 0.18, ridge_z - eave_z - 0.2), loc=(bx, 0.0, (eave_z + ridge_z) * 0.5))
    # Longitudinal ridge beam & skylight purlins
    add_box_bm(bm_st, size=(W + 0.2, 0.30, 0.32), loc=(0.0, 0.0, ridge_z - 0.15))
    for side in (-1.0, 1.0):
        for frac in (0.35, 0.70):
            py = side * hd * frac
            pz = ridge_z - (ridge_z - eave_z) * frac - 0.1
            add_box_bm(bm_st, size=(W, 0.16, 0.18), loc=(0.0, py, pz))
    # Roll-up shutter steel drum housings & jamb guards
    for sy in (-hd - 0.15, hd + 0.15):
        add_cylinder_bm(bm_st, 0.28, 0.28, 5.4, segs=10, loc=(0.0, sy, 4.65), rot=(0, math.pi / 2, 0))
        for sx in (-2.55, 2.55):
            add_box_bm(bm_st, size=(0.22, 0.36, 4.5), loc=(sx, sy * 0.96, 2.25))
    new_mesh_obj("Warehouse_Steel", bm_st, "pbr_rusted_metal", smooth=False, uv_scale=0.4)

    export_glb("building_warehouse_enterable.glb")


# ------------------------------------------------------------------------------
# 4. OVERPASS DECK SEGMENT (18m L along X x 14m W along Y, 2.2m deck + 6.5m piers)
#    Usable flat as walkable shelter viaduct OR pitched 14-20 deg as collapsed ramp!
# ------------------------------------------------------------------------------
def build_overpass_deck_segment():
    clear_scene(arch=True)
    L, W = 18.0, 14.0
    pier_h = 6.5
    deck_t = 2.2
    deck_top = pier_h + deck_t  # 8.7m

    # --- Concrete Box-Girder Deck, Flared Twin Piers, Cap Girder, Jersey Side Walls ---
    bm_c = bmesh.new()
    # Twin flared bridge piers at X = +4.6, Y = +/- 3.65 (leaves huge walkable shelter underneath!)
    pier_x = 4.6
    for py in (-3.65, 3.65):
        # Flared footing plinth
        add_box_bm(bm_c, size=(2.6, 2.6, 0.85), loc=(pier_x, py, 0.425), bevel=0.08)
        # Tapered octagonal highway pier shaft (Z = 0.8 -> 5.5)
        add_cylinder_bm(bm_c, 1.05, 0.88, 4.8, segs=8, loc=(pier_x, py, 3.15))
        # Flared column capital
        add_cylinder_bm(bm_c, 0.88, 1.38, 0.95, segs=8, loc=(pier_x, py, 5.45))
    # Massive hammerhead cross-cap girder bridging both piers (Z = 5.5..6.5)
    cap_prof = [(-6.2, 6.5), (6.2, 6.5), (5.3, 5.45), (-5.3, 5.45)]
    add_prism_bm(bm_c, cap_prof, 2.2, axis="X", loc=(pier_x, 0.0, 0.0))

    # Box-girder deck cross-section (profile in (Y, Z), extruded along X = 18m)
    # Sloped outer wings + deep central twin box-girder spine
    deck_prof = [
        (-7.0, 8.64),
        (-7.0, 7.95),
        (-5.2, 7.40),
        (-4.5, 6.50),
        (4.5, 6.50),
        (5.2, 7.40),
        (7.0, 7.95),
        (7.0, 8.64),
    ]
    add_prism_bm(bm_c, deck_prof, L, axis="X", loc=(0.0, 0.0, 0.0))

    # Tapered Jersey side barriers along Y = +/- 6.62 (Z = 8.64..9.78)
    jersey_l = [(-7.0, 8.64), (-6.30, 8.64), (-6.38, 8.98), (-6.54, 9.78), (-6.92, 9.78), (-7.0, 9.0)]
    jersey_r = [(7.0, 8.64), (7.0, 9.0), (6.92, 9.78), (6.54, 9.78), (6.38, 8.98), (6.30, 8.64)]
    add_prism_bm(bm_c, jersey_l, L - 0.15, axis="X", loc=(0.0, 0.0, 0.0))
    add_prism_bm(bm_c, jersey_r, L - 0.15, axis="X", loc=(0.0, 0.0, 0.0))

    # Fractured jagged concrete chunks protruding at both broken deck ends (X = +/- 9.0)
    rng = random.Random(47)
    for end_s in (-1.0, 1.0):
        for py in (-5.2, -2.6, 0.2, 2.8, 5.1):
            add_box_bm(
                bm_c,
                size=(rng.uniform(0.6, 1.3), rng.uniform(1.4, 2.5), rng.uniform(0.7, 1.5)),
                loc=(end_s * (L * 0.5 + 0.15), py, rng.uniform(7.2, 8.0)),
                rot=(rng.uniform(-0.1, 0.1), rng.uniform(-0.2, 0.2), rng.uniform(-0.15, 0.15)),
                bevel=0.05,
            )
    new_mesh_obj("Overpass_Concrete", bm_c, "pbr_concrete", smooth=False, uv_scale=0.25)

    # --- Planar Asphalt Roadway Surface on Top (clean walkable surface at Z = 8.70m!) ---
    bm_a = bmesh.new()
    add_box_bm(bm_a, size=(L + 0.02, 12.6, 0.12), loc=(0.0, 0.0, deck_top - 0.06))
    new_mesh_obj("Overpass_Asphalt", bm_a, "pbr_asphalt", smooth=False, ground_ao=False, uv_scale=0.25)

    # --- Protruding Bent Fractured Rebar Rods + Steel Expansion Joints ---
    bm_r = bmesh.new()
    for end_s in (-1.0, 1.0):
        pts = [(end_s * (L * 0.5), py, pz) for py in (-5.8, -4.1, -2.3, -0.4, 1.5, 3.4, 5.2) for pz in (7.4, 8.2)]
        _add_rebar_cluster(bm_r, pts, Vector((end_s, 0.0, -0.22)), length=1.65, seed=int(50 + end_s * 7))
    # Drainage grates / expansion plates
    for ex in (-8.7, 8.7):
        add_box_bm(bm_r, size=(0.35, 12.5, 0.04), loc=(ex, 0.0, deck_top + 0.01))
    new_mesh_obj("Overpass_Rebar", bm_r, "pbr_rusted_metal", smooth=False, ground_ao=False, uv_scale=0.5)

    export_glb("overpass_deck_segment.glb")


# ------------------------------------------------------------------------------
# 5. CATHEDRAL ARCH BAY (12m W across nave X, 8m bay length Y, 18m H)
#    Pointed Gothic ribbed arches, clustered stone nave columns, flying buttresses
# ------------------------------------------------------------------------------
def build_cathedral_arch_bay():
    clear_scene(arch=True)
    nav_half = 5.4
    bay_half = 3.7

    bm = bmesh.new()
    # 4 Clustered Gothic Stone Nave Columns at (+/-5.4, +/-3.7), Z = 0..11.2m
    for sx in (-nav_half, nav_half):
        for sy in (-bay_half, bay_half):
            # Stepped octagonal stone plinth
            add_cylinder_bm(bm, 1.25, 1.15, 0.65, segs=8, loc=(sx, sy, 0.325))
            add_cylinder_bm(bm, 1.05, 0.95, 0.70, segs=8, loc=(sx, sy, 1.0))
            # Central core pier + 4 engaged Gothic colonnette shafts
            add_cylinder_bm(bm, 0.72, 0.68, 10.2, segs=10, loc=(sx, sy, 6.2))
            for ang in (0, math.pi * 0.5, math.pi, math.pi * 1.5):
                add_cylinder_bm(
                    bm, 0.24, 0.22, 10.0, segs=8,
                    loc=(sx + math.cos(ang) * 0.64, sy + math.sin(ang) * 0.64, 6.2)
                )
            # Carved flared capital band at Z = 11.2m
            add_cylinder_bm(bm, 0.85, 1.18, 0.75, segs=8, loc=(sx, sy, 11.25))
            # Upper clerestory pilaster above capital
            add_box_bm(bm, size=(1.1, 1.1, 6.2), loc=(sx, sy, 14.5), bevel=0.05)

    # Transverse Pointed Gothic Vault Arches across nave at Y = -3.7 and +3.7
    for sy in (-bay_half, bay_half):
        add_gothic_arch_bm(bm, span=nav_half * 2.0, rise=6.4, rib_w=0.72, rib_d=0.82, loc=(0, sy, 11.4), segs_half=7)
    # Longitudinal side aisle pointed arches along X = +/-5.4 (walkable side openings!)
    for sx in (-nav_half, nav_half):
        add_gothic_arch_bm(
            bm, span=bay_half * 2.0, rise=3.6, rib_w=0.62, rib_d=0.75,
            loc=(sx, 0, 7.6), rot=(0, 0, math.pi * 0.5), segs_half=6
        )
        # Upper clerestory spandrel parapet wall (partially ruined along top)
        add_box_bm(bm, size=(0.72, bay_half * 2.0, 2.8), loc=(sx, 0, 12.6), bevel=0.04)
        add_box_bm(bm, size=(0.68, 2.6, 2.4), loc=(sx, -2.2, 15.2), bevel=0.04)
        add_box_bm(bm, size=(0.68, 2.2, 1.8), loc=(sx, 2.4, 14.9), bevel=0.04)

    # Diagonal Gothic Ribbed Cross-Vaults spanning the 12x8m bay (meeting at apex Z=17.5m)
    diag_span = math.hypot(nav_half * 2.0, bay_half * 2.0)
    diag_ang = math.atan2(bay_half, nav_half)
    add_gothic_arch_bm(bm, span=diag_span, rise=6.2, rib_w=0.45, rib_d=0.45, loc=(0, 0, 11.4), rot=(0, 0, diag_ang), segs_half=7)
    add_gothic_arch_bm(bm, span=diag_span, rise=6.2, rib_w=0.45, rib_d=0.45, loc=(0, 0, 11.4), rot=(0, 0, -diag_ang), segs_half=7)
    # Central carved vault keystone boss
    add_sphere_bm(bm, radius=0.65, scale=(1.0, 1.0, 0.7), loc=(0, 0, 17.5), segs=10, rings=6)

    # Partially shattered masonry vault web over flanks (provides TriPod roof shelter w/ dramatic open sky tear!)
    for side in (-1.0, 1.0):
        add_box_bm(bm, size=(3.8, 7.6, 0.42), loc=(side * 3.4, 0.0, 15.6), rot=(0, -side * 0.52, 0), bevel=0.04)
    # Intact north/south vault webbing strips
    add_box_bm(bm, size=(5.6, 2.2, 0.38), loc=(0.0, -2.6, 17.1), rot=(0.15, 0, 0), bevel=0.04)

    # Exterior Flying Buttresses (X = +/- 8.6m) + arched flyers + Gothic spire pinnacles
    for side in (-1.0, 1.0):
        for sy in (-bay_half, bay_half):
            bx = side * 8.6
            # Heavy stepped outer buttress pier
            add_box_bm(bm, size=(2.0, 1.5, 6.2), loc=(bx, sy, 3.1), bevel=0.06)
            add_box_bm(bm, size=(1.55, 1.3, 5.4), loc=(bx - side * 0.15, sy, 8.9), bevel=0.05)
            add_box_bm(bm, size=(1.15, 1.1, 3.2), loc=(bx - side * 0.25, sy, 13.1), bevel=0.04)
            # Pointed pinnacle finial cap
            add_cylinder_bm(bm, 0.62, 0.08, 2.8, segs=4, loc=(bx - side * 0.25, sy, 16.0), rot=(0, 0, math.pi * 0.25))
            # Lower & upper arched stone flying struts bracing nave wall
            for fz in (9.6, 13.2):
                add_box_bm(
                    bm, size=(3.2, 0.58, 0.72),
                    loc=(side * 7.0, sy, fz),
                    rot=(0, -side * 0.42, 0),
                    bevel=0.04,
                )

    new_mesh_obj("Cathedral_ArchBay", bm, "pbr_gothic_stone", smooth=False, uv_scale=0.25)
    export_glb("cathedral_arch_bay.glb")


# ------------------------------------------------------------------------------
# 6. CATHEDRAL FACADE WEST (24m W x 6m D x 28m H)
#    Twin shattered Gothic towers, hollow circular Rose Window tracery,
#    6m wide enterable central portal arch
# ------------------------------------------------------------------------------
def build_cathedral_facade_west():
    clear_scene(arch=True)
    bm = bmesh.new()

    # --- Central Portal Bay (X in [-5.4, +5.4], 6.0m wide OPEN portal [-3.0, +3.0], H=6.8m) ---
    # Deeply stepped Gothic portal jamb piers flanking the 6.0m opening
    for side in (-1.0, 1.0):
        add_box_bm(bm, size=(2.4, 5.4, 9.2), loc=(side * 4.2, 0.0, 4.6), bevel=0.06)
        add_box_bm(bm, size=(1.1, 5.8, 7.6), loc=(side * 3.55, -0.25, 3.8), bevel=0.05)
    # Recessed stepped pointed archivolts crowning the 6m portal
    for k, (sp, dp, yo) in enumerate(((6.0, 4.8, 0.0), (6.7, 1.2, -2.5), (7.4, 0.9, -2.9))):
        add_gothic_arch_bm(bm, span=sp, rise=3.6 + k * 0.25, rib_w=0.68, rib_d=dp, loc=(0, yo, 4.0), segs_half=7)
    # Steep Gothic gable pediment above central portal
    gable = [(-4.2, 7.8), (4.2, 7.8), (0.0, 10.6)]
    add_prism_bm(bm, gable, 1.1, axis="Y", loc=(0.0, -2.4, 0.0))

    # --- Hollow Circular Rose Window Wall (Z = 10.2..18.2m, center (0, 0, 14.0), R = 3.1m) ---
    rose_z = 14.0
    rose_r = 3.15
    # Side spandrel walls framing the circular rose window (leaving hollow center open!)
    for side in (-1.0, 1.0):
        add_box_bm(bm, size=(2.15, 3.6, 8.2), loc=(side * 4.35, 0.2, 14.1), bevel=0.05)
    # Upper gable & shattered cornice above Rose Window
    add_box_bm(bm, size=(10.6, 3.6, 1.6), loc=(0.0, 0.2, 18.2), bevel=0.05)
    add_prism_bm(bm, [(-4.8, 19.0), (4.8, 19.0), (-0.8, 22.8), (2.2, 20.6)], 1.6, axis="Y", loc=(0.0, -0.4, 0.0))

    # Hollow Rose Window Outer Stone Ring (16 stone segments around radius 3.15m)
    n_seg = 16
    for i in range(n_seg):
        a0 = (i / n_seg) * math.tau
        a1 = ((i + 1) / n_seg) * math.tau
        am = 0.5 * (a0 + a1)
        seg_l = 2.0 * rose_r * math.sin(math.pi / n_seg) + 0.14
        add_box_bm(
            bm,
            size=(0.68, 1.9, seg_l),
            loc=(math.cos(am) * rose_r, -0.5, rose_z + math.sin(am) * rose_r),
            rot=(0.0, -am, 0.0),
            bevel=0.04,
        )
    # Inner Tracery Ring (radius 1.75m, gap blown out at upper-right i in (2,3))
    for i in range(12):
        if i in (2, 3):
            continue
        am = ((i + 0.5) / 12.0) * math.tau
        add_box_bm(
            bm,
            size=(0.30, 0.85, 0.96),
            loc=(math.cos(am) * 1.75, -0.5, rose_z + math.sin(am) * 1.75),
            rot=(0.0, -am, 0.0),
            bevel=0.02,
        )
    # Central Stone Oculus Hub & 10 Radiating Tracery Spokes (2 blasted out!)
    add_cylinder_bm(bm, 0.58, 0.58, 1.0, segs=12, loc=(0, -0.5, rose_z), rot=(math.pi * 0.5, 0, 0))
    for i in range(12):
        if i in (2, 3):
            continue
        ang = (i / 12.0) * math.tau
        add_box_bm(
            bm,
            size=(rose_r - 0.55, 0.42, 0.20),
            loc=(math.cos(ang) * (rose_r * 0.52), -0.5, rose_z + math.sin(ang) * (rose_r * 0.52)),
            rot=(0.0, -ang, 0.0),
            bevel=0.02,
        )

    # --- Twin Shattered Gothic Bell Towers (Left X=-8.6 -> 28m, Right X=+8.6 -> blasted 22.2m) ---
    for side, tx, th in ((-1.0, -8.6, 26.2), (1.0, 8.6, 21.6)):
        # Massive tower corner buttress piers (leaving hollow tall lancet belfry openings!)
        for cx in (-2.6, 2.6):
            for cy in (-2.4, 2.4):
                # Jagged top height variation on shattered right tower
                ch = th + (1.6 if (side < 0 and cx < 0) else (-1.8 if (side > 0 and cx > 0) else 0.0))
                add_box_bm(bm, size=(1.65, 1.55, ch), loc=(tx + cx, cy, ch * 0.5), bevel=0.06)
        # Solid lower tower base up to Z=11.0m with recessed blind Gothic niche
        add_box_bm(bm, size=(6.4, 5.4, 11.0), loc=(tx, 0.0, 5.5), bevel=0.06)
        # Mid gallery string courses
        for sz in (6.5, 11.2, 16.5):
            add_box_bm(bm, size=(7.1, 6.2, 0.55), loc=(tx, 0.0, sz), bevel=0.05)
        # Upper tower belfry walls with hollow pointed lancet windows
        if side < 0:
            # Tall left tower up to 28m with corner spire pinnacles
            add_box_bm(bm, size=(5.6, 0.9, 2.6), loc=(tx, -2.3, 24.4), bevel=0.05)
            add_box_bm(bm, size=(5.6, 0.9, 2.6), loc=(tx, 2.3, 24.4), bevel=0.05)
            add_box_bm(bm, size=(0.9, 5.2, 2.6), loc=(tx - 2.6, 0.0, 24.4), bevel=0.05)
            add_box_bm(bm, size=(0.9, 5.2, 2.6), loc=(tx + 2.6, 0.0, 24.4), bevel=0.05)
            # Pointed belfry arches
            add_gothic_arch_bm(bm, span=3.4, rise=2.6, rib_w=0.55, rib_d=0.95, loc=(tx, -2.3, 20.5), segs_half=5)
            # Corner spire pinnacles topping 28.0m
            for cx, cy, ph in ((-2.6, -2.4, 3.2), (-2.6, 2.4, 2.9), (2.6, -2.4, 2.6), (2.6, 2.4, 2.2)):
                add_cylinder_bm(bm, 0.72, 0.09, ph, segs=4, loc=(tx + cx, cy, 25.4 + ph * 0.5), rot=(0, 0, math.pi * 0.25))
        else:
            # Right tower blasted diagonally at ~20-22.5m!
            add_box_bm(bm, size=(3.8, 1.1, 3.4), loc=(tx - 1.2, -2.2, 18.8), rot=(0, 0.14, 0), bevel=0.05)
            add_box_bm(bm, size=(4.6, 1.1, 4.2), loc=(tx - 0.6, 2.2, 19.2), rot=(0, 0.10, 0), bevel=0.05)
            add_box_bm(bm, size=(1.1, 4.8, 4.0), loc=(tx - 2.6, 0.0, 19.6), bevel=0.05)
            add_cylinder_bm(bm, 0.68, 0.12, 2.4, segs=4, loc=(tx - 2.6, 2.4, 22.0), rot=(0, 0, math.pi * 0.25))

    new_mesh_obj("Cathedral_Facade_Stone", bm, "pbr_gothic_stone", smooth=False, uv_scale=0.25)

    # Exposed rusted bell beam & iron tie rods in shattered right belfry
    bm_m = bmesh.new()
    add_box_bm(bm_m, size=(4.2, 0.32, 0.36), loc=(8.2, 0.0, 18.6), rot=(0.08, -0.22, 0.1))
    add_cylinder_bm(bm_m, 0.75, 0.35, 1.15, segs=10, loc=(7.6, -0.2, 17.5), rot=(0.2, 0.3, 0))
    new_mesh_obj("Cathedral_Facade_Iron", bm_m, "pbr_rusted_metal", smooth=False, ground_ao=False)

    export_glb("cathedral_facade_west.glb")


# ------------------------------------------------------------------------------
# 7. SUBWAY ENTRANCE (6m W x 9m D x 3.8m H)
#    Cast-iron metro stair canopy, concrete stairwell parapet walls, hazard rails
# ------------------------------------------------------------------------------
def build_subway_entrance():
    clear_scene(arch=True)
    W, D = 6.0, 9.0
    hw, hd = W * 0.5, D * 0.5

    # --- Concrete Stairwell Parapet Walls + Descending Steps ---
    bm_c = bmesh.new()
    # Left, Right & Rear parapet walls (Z = 0..1.18m) with beveled stone coping
    add_box_bm(bm_c, size=(0.45, D, 1.12), loc=(-hw + 0.225, 0.0, 0.56), bevel=0.03)
    add_box_bm(bm_c, size=(0.45, D, 1.12), loc=(hw - 0.225, 0.0, 0.56), bevel=0.03)
    add_box_bm(bm_c, size=(W, 0.48, 1.18), loc=(0.0, hd - 0.24, 0.59), bevel=0.03)
    # Wide coping cap ledges
    add_box_bm(bm_c, size=(0.56, D + 0.1, 0.14), loc=(-hw + 0.225, 0.0, 1.18), bevel=0.02)
    add_box_bm(bm_c, size=(0.56, D + 0.1, 0.14), loc=(hw - 0.225, 0.0, 1.18), bevel=0.02)
    add_box_bm(bm_c, size=(W + 0.1, 0.58, 0.14), loc=(0.0, hd - 0.24, 1.24), bevel=0.02)
    # Entry sidewalk threshold apron & descending interior concrete stairs
    add_box_bm(bm_c, size=(W + 0.6, 1.1, 0.12), loc=(0.0, -hd - 0.35, 0.06), bevel=0.02)
    for i in range(7):
        sz = -0.18 * i
        sy = -hd + 1.1 + i * 0.85
        add_box_bm(bm_c, size=(W - 0.9, 0.90, 0.24), loc=(0.0, sy, sz - 0.08))
    new_mesh_obj("Subway_Concrete", bm_c, "pbr_concrete", smooth=False, uv_scale=0.30)

    # --- Cast-Iron Canopy Posts, Trusses, Sign Header & Dark Descending Tunnel Backing ---
    bm_i = bmesh.new()
    # 6 slender fluted cast-iron columns rising from parapet walls
    for sx in (-hw + 0.25, hw - 0.25):
        for sy in (-hd + 0.45, 0.0, hd - 0.45):
            add_cylinder_bm(bm_i, 0.12, 0.09, 2.05, segs=8, loc=(sx, sy, 2.2))
            add_box_bm(bm_i, size=(0.24, 0.24, 0.14), loc=(sx, sy, 1.28), bevel=0.02)
            # Decorative diagonal iron gusset brackets
            add_box_bm(bm_i, size=(0.55, 0.08, 0.08), loc=(sx - math.copysign(0.28, sx), sy, 2.95), rot=(0, math.copysign(0.65, sx), 0))
    # Longitudinal eave beams & arched canopy ribs
    for sx in (-hw + 0.25, hw - 0.25):
        add_box_bm(bm_i, size=(0.16, D + 0.3, 0.22), loc=(sx, 0.0, 3.18), bevel=0.02)
    for sy in (-hd + 0.45, -1.5, 1.5, hd - 0.45):
        add_gothic_arch_bm(bm_i, span=W - 0.4, rise=0.68, rib_w=0.14, rib_d=0.14, loc=(0, sy, 3.15), segs_half=4)
    # Front "METRO" header fascia sign plate
    add_box_bm(bm_i, size=(W - 0.2, 0.18, 0.56), loc=(0.0, -hd + 0.15, 3.22), bevel=0.02)
    # Dark interior stairwell portal backdrop at rear
    add_box_bm(bm_i, size=(W - 0.95, 0.35, 2.6), loc=(0.0, hd - 0.65, 0.1))
    # Center stainless handrail down stairs
    add_box_bm(bm_i, size=(0.08, 5.6, 0.08), loc=(0.0, -0.6, 0.65), rot=(-0.21, 0, 0))
    for py, pz in ((-3.2, 0.55), (-0.8, 0.15), (1.6, -0.30)):
        add_cylinder_bm(bm_i, 0.035, 0.035, 1.0, segs=6, loc=(0.0, py, pz))
    new_mesh_obj("Subway_Ironwork", bm_i, "pbr_dark_alloy", smooth=False, uv_scale=0.5)

    # --- Corrugated Arched Canopy Roof & Hazard Entry Guardrails ---
    bm_r = bmesh.new()
    for side in (-1.0, 1.0):
        add_box_bm(bm_r, size=(3.15, D + 0.5, 0.10), loc=(side * 1.48, 0.0, 3.55), rot=(0, side * 0.22, 0))
    new_mesh_obj("Subway_Canopy", bm_r, "pbr_corrugated", smooth=False, ground_ao=False, uv_scale=0.35)

    bm_hz = bmesh.new()
    # Tubular hazard rails along front corners
    for sx in (-hw + 0.25, hw - 0.25):
        add_cylinder_bm(bm_hz, 0.055, 0.055, 1.05, segs=8, loc=(sx, -hd - 0.45, 0.525))
    add_box_bm(bm_hz, size=(0.95, 0.09, 0.16), loc=(-hw + 0.65, -hd - 0.45, 0.88), bevel=0.02)
    add_box_bm(bm_hz, size=(0.95, 0.09, 0.16), loc=(hw - 0.65, -hd - 0.45, 0.88), bevel=0.02)
    new_mesh_obj("Subway_Hazard", bm_hz, "pbr_rusted_metal", smooth=False, tint=(0.95, 0.72, 0.22))

    # Glowing Metro emerald sign tube
    bm_e = bmesh.new()
    add_box_bm(bm_e, size=(3.8, 0.08, 0.14), loc=(0.0, -hd + 0.04, 3.22))
    new_mesh_obj("Subway_SignGlow", bm_e, "pbr_emissive_emerald", smooth=False, ground_ao=False)

    export_glb("subway_entrance.glb")


# ------------------------------------------------------------------------------
# 8 (Compat Alias). RUINED BUILDING (12 x 10 x 18m lean zero-texture upgrade)
# ------------------------------------------------------------------------------
def build_ruined_building():
    clear_scene(arch=True)
    bm_c = bmesh.new()
    for sx in (-5.5, -1.9, 1.9, 5.5):
        for sy in (-4.5, 4.5):
            add_box_bm(bm_c, size=(0.9, 0.9, 17.5), loc=(sx, sy, 8.75), bevel=0.04)
    for sy in (-4.5, 0.0, 4.5):
        for sx in (-5.5, 5.5):
            add_box_bm(bm_c, size=(0.9, 0.9, 17.5), loc=(sx, sy, 8.75), bevel=0.04)
    for fz in (3.8, 7.6, 11.4, 15.2, 17.2):
        add_box_bm(bm_c, size=(12.0, 10.0, 0.68), loc=(0, 0, fz), bevel=0.04)
    add_box_bm(bm_c, size=(4.5, 0.9, 1.6), loc=(-3.1, -4.4, 18.0), rot=(0, 0.05, 0), bevel=0.04)
    add_box_bm(bm_c, size=(3.6, 0.9, 1.1), loc=(3.5, 4.4, 17.7), rot=(0, -0.07, 0), bevel=0.04)
    add_box_bm(bm_c, size=(2.6, 2.0, 1.4), loc=(1.8, -0.8, 18.0), bevel=0.05)
    add_box_bm(bm_c, size=(12.4, 10.4, 0.85), loc=(0, 0, 0.425), bevel=0.06)
    new_mesh_obj("Building_Facade", bm_c, "pbr_concrete", smooth=False, uv_scale=0.28)

    bm_w = bmesh.new()
    add_box_bm(bm_w, size=(11.1, 9.1, 16.6), loc=(0, 0, 8.3))
    new_mesh_obj("Building_InteriorCore", bm_w, "pbr_window_facade", smooth=False, ground_ao=False)
    export_glb("ruined_building.glb")


# ==============================================================================
# PART 3: VEHICLES, COVER, INDUSTRIAL PROPS, CLUTTER, LANDMARKS & INTERACTIVES
# ==============================================================================

# ------------------------------------------------------------------------------
# 9. RUINED CAR (4.5m L along Y x 1.92m W along X x 1.45m H)
#    Sculpted sedan w/ sunken wheel arches, popped skewed hood exposing engine,
#    sloped A/B/C pillars, crumpled roof, 5-spoke wheel rims
# ------------------------------------------------------------------------------
def build_ruined_car():
    clear_scene()
    # --- Sculpted Painted Chassis Body (pbr_painted_chassis — supports setColorAt!) ---
    bm_b = bmesh.new()
    # Side-silhouette profile with genuine sunken circular wheel-arch cutouts!
    # Profile in (Y, Z), front is -Y (-2.22), rear is +Y (+2.22)
    car_side_prof = [
        (-2.18, 0.36), (-2.22, 0.62), (-2.08, 0.84), (-1.70, 0.90),  # front nose & fender top
        (-0.82, 0.96), (0.92, 0.98), (1.88, 0.96), (2.18, 0.88),     # beltline & rear trunk deck
        (2.22, 0.56), (2.15, 0.34),                                   # rear bumper tail
        # Rear wheel arch cutout around Y = +1.36
        (1.76, 0.34), (1.72, 0.58), (1.56, 0.74), (1.36, 0.78), (1.16, 0.74), (1.00, 0.58), (0.96, 0.34),
        # Lower rocker sill between wheels
        (-0.96, 0.34),
        # Front wheel arch cutout around Y = -1.36
        (-1.00, 0.58), (-1.16, 0.74), (-1.36, 0.78), (-1.56, 0.74), (-1.72, 0.58), (-1.76, 0.34),
    ]
    # Extrude main outer left/right body fenders & cabin lower tub (leaving open engine bay & wheel wells!)
    for side in (-1.0, 1.0):
        add_prism_bm(bm_b, car_side_prof, 0.34, axis="X", loc=(side * 0.76, 0.0, 0.0))
    # Central lower cabin floor & rear trunk deck (leaving front engine bay Y in [-2.0, -0.88] open!)
    add_box_bm(bm_b, size=(1.32, 2.85, 0.56), loc=(0.0, 0.65, 0.64), bevel=0.04)
    # Front upper radiator support crossmember & rear trunk lip
    add_box_bm(bm_b, size=(1.76, 0.20, 0.24), loc=(0.0, -2.08, 0.74), bevel=0.03)
    add_box_bm(bm_b, size=(1.68, 0.92, 0.14), loc=(0.0, 1.66, 0.95), rot=(-0.05, 0, 0), bevel=0.03)

    # Popped, skewed & slightly crumpled hood hinged near windshield exposing engine!
    add_box_bm(bm_b, size=(1.54, 1.24, 0.07), loc=(0.04, -1.42, 1.12), rot=(-0.31, 0.07, -0.05), bevel=0.025)

    # Crumpled roof panel (slightly buckled/depressed on passenger side)
    add_box_bm(bm_b, size=(1.42, 1.72, 0.09), loc=(-0.02, 0.26, 1.41), rot=(0.03, -0.04, 0.0), bevel=0.03)

    # Sloped hollow A-pillars, vertical B-pillars, sloped C-pillars + roof rails
    for side in (-1.0, 1.0):
        # Sloped A-pillar (front windshield frame)
        add_box_bm(bm_b, size=(0.09, 0.11, 0.68), loc=(side * 0.70, -0.68, 1.19), rot=(-0.56, side * 0.16, 0.0), bevel=0.015)
        # B-pillar (mid door post)
        add_box_bm(bm_b, size=(0.09, 0.13, 0.52), loc=(side * 0.72, 0.22, 1.19), rot=(0.0, side * 0.14, 0.0), bevel=0.015)
        # Sloped C-pillar (rear window frame)
        add_box_bm(bm_b, size=(0.10, 0.18, 0.66), loc=(side * 0.70, 1.12, 1.19), rot=(0.54, side * 0.16, 0.0), bevel=0.015)
        # Side mirrors
        add_box_bm(bm_b, size=(0.18, 0.10, 0.09), loc=(side * 0.96, -0.68, 1.02), bevel=0.02)
        # Sculpted wheel-arch eyebrow fender flares
        for wy in (-1.36, 1.36):
            add_box_bm(bm_b, size=(0.12, 0.72, 0.10), loc=(side * 0.92, wy, 0.78), bevel=0.02)

    new_mesh_obj("Car_Body", bm_b, "pbr_painted_chassis", smooth=True, uv_scale=0.5)

    # --- Dark Alloy Underbody, Exposed Engine Block, Grille, Skewed Bumpers, Seats & 4 Wheels w/ Rims ---
    bm_d = bmesh.new()
    # Underbody floor pan & sunken wheel-well housings
    add_box_bm(bm_d, size=(1.55, 3.8, 0.16), loc=(0.0, 0.0, 0.34))
    # Front radiator grille recess & crooked hanging front bumper + rear bumper
    add_box_bm(bm_d, size=(1.50, 0.16, 0.28), loc=(0.0, -2.16, 0.54), bevel=0.02)
    add_box_bm(bm_d, size=(1.94, 0.24, 0.22), loc=(-0.04, -2.20, 0.34), rot=(0.04, 0.07, 0.04), bevel=0.03)
    add_box_bm(bm_d, size=(1.92, 0.22, 0.22), loc=(0.0, 2.20, 0.34), bevel=0.03)
    # Detailed Exposed Engine Block, Valve Cover, Intake & Radiator under popped hood!
    add_box_bm(bm_d, size=(0.72, 0.78, 0.42), loc=(0.0, -1.44, 0.62), bevel=0.03)
    add_box_bm(bm_d, size=(0.56, 0.54, 0.16), loc=(0.0, -1.40, 0.86), bevel=0.02)
    add_box_bm(bm_d, size=(0.98, 0.12, 0.40), loc=(0.0, -1.95, 0.58), bevel=0.02)
    add_cylinder_bm(bm_d, 0.14, 0.14, 0.26, segs=8, loc=(0.45, -1.25, 0.76))
    # Interior dashboard + 2 front bucket seats + steering wheel visible through hollow windows
    add_box_bm(bm_d, size=(1.36, 0.35, 0.24), loc=(0.0, -0.62, 0.94), bevel=0.03)
    for sx in (-0.36, 0.36):
        add_box_bm(bm_d, size=(0.44, 0.18, 0.54), loc=(sx, 0.18, 1.02), rot=(0.18, 0, 0), bevel=0.04)
    # 4 Wheels (tires + recessed metallic hubcaps/rims; front-left slightly turned!)
    for ix, wx in enumerate((-0.82, 0.82)):
        for iy, wy in enumerate((-1.36, 1.36)):
            steer = 0.22 if (iy == 0) else 0.0
            # Outer tire cylinder
            add_cylinder_bm(bm_d, 0.34, 0.34, 0.24, segs=16, loc=(wx, wy, 0.34), rot=(0, math.pi * 0.5, steer))
            # Recessed metallic wheel rim hub & spokes
            rim_x = wx + math.copysign(0.11, wx)
            add_cylinder_bm(bm_d, 0.20, 0.20, 0.05, segs=12, loc=(rim_x, wy, 0.34), rot=(0, math.pi * 0.5, steer), mat_idx=1)
            add_cylinder_bm(bm_d, 0.06, 0.06, 0.08, segs=8, loc=(rim_x + math.copysign(0.01, wx), wy, 0.34), rot=(0, math.pi * 0.5, steer), mat_idx=1)

    new_mesh_obj("Car_Details", bm_d, ["pbr_dark_alloy", "pbr_gunmetal"], smooth=True, uv_scale=0.6)
    export_glb("ruined_car.glb")


# ------------------------------------------------------------------------------
# 10. ABANDONED BUS (11.5m L along Y x 2.6m W along X x 3.1m H)
#     Wrecked city transit bus w/ 7 hollow window bays, roof AC pods, seats
# ------------------------------------------------------------------------------
def build_abandoned_bus():
    clear_scene(arch=True)
    L, W = 11.5, 2.6
    hl, hw = L * 0.5, W * 0.5

    # --- Painted Transit Bus Shell (with genuinely HOLLOW side & front window bays!) ---
    bm_b = bmesh.new()
    # Lower side body panels (Z = 0.42..1.45) with wheel well gaps
    for side in (-1.0, 1.0):
        # Front, mid, rear lower body skirt sections around wheel arches at Y = -3.4 and +3.0
        add_box_bm(bm_b, size=(0.16, 1.75, 1.02), loc=(side * (hw - 0.08), -4.85, 0.93), bevel=0.03)
        add_box_bm(bm_b, size=(0.16, 5.15, 1.02), loc=(side * (hw - 0.08), -0.20, 0.93), bevel=0.03)
        add_box_bm(bm_b, size=(0.16, 2.10, 1.02), loc=(side * (hw - 0.08), 4.65, 0.93), bevel=0.03)
        # Fender arches over wheel wells
        for wy in (-3.4, 3.0):
            add_box_bm(bm_b, size=(0.18, 1.35, 0.32), loc=(side * (hw - 0.08), wy, 1.28), bevel=0.03)
        # Upper roof fascia beam above hollow windows (Z = 2.48..2.92)
        add_box_bm(bm_b, size=(0.18, L - 0.1, 0.44), loc=(side * (hw - 0.09), 0.0, 2.70), bevel=0.04)
        # 8 thin vertical window mullions framing 7 HOLLOW window bays along each side!
        for k in range(8):
            py = -5.45 + k * 1.54
            add_box_bm(bm_b, size=(0.14, 0.14, 1.08), loc=(side * (hw - 0.08), py, 1.96), bevel=0.015)

    # Front nose cowl below panoramic windshield + destination header box
    add_box_bm(bm_b, size=(W - 0.06, 0.32, 1.04), loc=(0.0, -hl + 0.16, 0.94), bevel=0.05)
    add_box_bm(bm_b, size=(W - 0.08, 0.36, 0.44), loc=(0.0, -hl + 0.18, 2.70), bevel=0.05)
    # Front center windshield mullion & rear solid engine bulkhead
    add_box_bm(bm_b, size=(0.12, 0.12, 1.08), loc=(0.0, -hl + 0.14, 1.96), rot=(-0.10, 0, 0))
    add_box_bm(bm_b, size=(W - 0.06, 0.34, 2.48), loc=(0.0, hl - 0.17, 1.66), bevel=0.05)
    # Bus roof slab (Z = 2.84..2.98)
    add_box_bm(bm_b, size=(W - 0.04, L - 0.10, 0.16), loc=(0.0, 0.0, 2.90), bevel=0.04)

    new_mesh_obj("Bus_Body", bm_b, "pbr_painted_chassis", smooth=False, uv_scale=0.35)

    # --- Dark Alloy Underframe, Floor Deck, Interior Seats, Bumpers, 4 Heavy Tires & Rooftop AC Pods ---
    bm_d = bmesh.new()
    # Floor deck & chassis frame
    add_box_bm(bm_d, size=(W - 0.25, L - 0.3, 0.24), loc=(0.0, 0.0, 0.44))
    # Front & Rear heavy rubber/steel bumpers
    add_box_bm(bm_d, size=(W + 0.06, 0.26, 0.28), loc=(0.0, -hl - 0.06, 0.44), bevel=0.04)
    add_box_bm(bm_d, size=(W + 0.06, 0.26, 0.28), loc=(0.0, hl + 0.06, 0.44), bevel=0.04)
    # Interior transit seat rows visible through hollow windows!
    for sy in (-3.8, -2.4, -1.0, 0.4, 1.8, 3.2, 4.4):
        for sx in (-0.82, 0.82):
            add_box_bm(bm_d, size=(0.68, 0.46, 0.50), loc=(sx, sy, 0.80), bevel=0.03)
            add_box_bm(bm_d, size=(0.68, 0.12, 0.62), loc=(sx, sy + 0.20, 1.24), bevel=0.02)
    # Driver console & wheel
    add_box_bm(bm_d, size=(0.85, 0.55, 0.65), loc=(-0.72, -4.95, 0.90), bevel=0.03)
    # Rooftop Twin AC Pods & Escape Hatch (reaching Z=3.18m, mat_idx=1 rusted metal)
    add_box_bm(bm_d, size=(1.68, 2.35, 0.32), loc=(0.0, -1.4, 3.08), bevel=0.05, mat_idx=1)
    add_box_bm(bm_d, size=(1.68, 2.15, 0.30), loc=(0.0, 2.2, 3.07), bevel=0.05, mat_idx=1)
    # Rear engine exhaust louvers
    for lz in (0.75, 1.05, 1.35):
        add_box_bm(bm_d, size=(1.85, 0.08, 0.10), loc=(0.0, hl + 0.02, lz), mat_idx=1)
    # 4 Heavy Bus Wheels (r=0.52m, dual-width rear)
    for sx in (-1.12, 1.12):
        for wy, ww in ((-3.4, 0.34), (3.0, 0.44)):
            add_cylinder_bm(bm_d, 0.52, 0.52, ww, segs=16, loc=(sx, wy, 0.52), rot=(0, math.pi * 0.5, 0))
            add_cylinder_bm(bm_d, 0.28, 0.28, 0.06, segs=10, loc=(sx + math.copysign(ww * 0.5, sx), wy, 0.52), rot=(0, math.pi * 0.5, 0), mat_idx=1)

    new_mesh_obj("Bus_Details", bm_d, ["pbr_dark_alloy", "pbr_rusted_metal"], smooth=False, uv_scale=0.45)
    export_glb("abandoned_bus.glb")


# ------------------------------------------------------------------------------
# 11. SHIPPING CONTAINER (Closed, 2.45m W along X x 6.1m L along Y x 2.6m H)
#     Corrugated steel ribs, ISO corner castings, double locking rear cargo doors
# ------------------------------------------------------------------------------
def _build_container_common(open_doors: bool):
    clear_scene(arch=True)
    W, L, H = 2.45, 6.10, 2.60
    hw, hl = W * 0.5, L * 0.5
    t = 0.12

    # --- Corrugated Steel Shell (pbr_corrugated — neutral albedo for instanceColor tinting!) ---
    bm_c = bmesh.new()
    if not open_doors:
        # Closed container: solid main hull + 16 corrugated vertical ribs per side + roof ribs
        add_box_bm(bm_c, size=(W - 0.08, L - 0.08, H - 0.08), loc=(0.0, 0.0, H * 0.5))
    else:
        # Hollow walkable interior! Floor, roof, 2 side walls, back end wall (+Y); open at -Y!
        add_box_bm(bm_c, size=(W - 0.06, L - 0.06, 0.12), loc=(0.0, 0.0, 0.06))
        add_box_bm(bm_c, size=(W - 0.06, L - 0.06, 0.14), loc=(0.0, 0.0, H - 0.07))
        for side in (-1.0, 1.0):
            add_box_bm(bm_c, size=(t, L - 0.06, H - 0.14), loc=(side * (hw - t * 0.5), 0.0, H * 0.5))
        # Closed rear wall (+Y)
        add_box_bm(bm_c, size=(W - 0.06, t, H - 0.14), loc=(0.0, hl - t * 0.5, H * 0.5))
        # Swung-open Double Cargo Doors at front (-Y = -3.05)!
        door_w = (W - 0.22) * 0.5
        # Left door (+X) swung open 135 deg outward
        ang_l = math.radians(-135.0)
        hl_piv = Vector((hw - 0.10, -hl + 0.05, H * 0.5))
        dl_c = hl_piv + Vector((-math.cos(ang_l) * door_w * 0.5, -math.sin(ang_l) * door_w * 0.5, 0.0))
        add_box_bm(bm_c, size=(door_w, 0.09, H - 0.28), loc=dl_c, rot=(0, 0, ang_l), bevel=0.015)
        # Right door (-X) swung open 120 deg outward
        ang_r = math.radians(122.0)
        hr_piv = Vector((-hw + 0.10, -hl + 0.05, H * 0.5))
        dr_c = hr_piv + Vector((math.cos(ang_r) * door_w * 0.5, math.sin(ang_r) * door_w * 0.5, 0.0))
        add_box_bm(bm_c, size=(door_w, 0.09, H - 0.28), loc=dr_c, rot=(0, 0, ang_r), bevel=0.015)

    # Vertical external corrugated steel ribs on both sides + roof ribs
    for k in range(15):
        ry = -2.65 + k * 0.378
        for side in (-1.0, 1.0):
            add_box_bm(bm_c, size=(0.06, 0.14, H - 0.28), loc=(side * (hw - 0.01), ry, H * 0.5))
        add_box_bm(bm_c, size=(W - 0.28, 0.14, 0.05), loc=(0.0, ry, H - 0.01))
    # Rear end vertical ribs
    for rx in (-0.75, -0.25, 0.25, 0.75):
        add_box_bm(bm_c, size=(0.14, 0.06, H - 0.28), loc=(rx, hl - 0.01, H * 0.5))

    recess = [(-1.05, 1.05, -2.9, 2.9, 0.1, 2.45, 0.65)] if open_doors else None
    new_mesh_obj("Container_Shell", bm_c, "pbr_corrugated", smooth=False, uv_scale=0.35, recess_zones=recess)

    # --- Structural Frame Rails, ISO Corner Castings & Locking Bars (pbr_dark_alloy) ---
    bm_f = bmesh.new()
    # 4 corner posts + 8 heavy ISO corner casting blocks
    for sx in (-hw + 0.07, hw - 0.07):
        for sy in (-hl + 0.07, hl - 0.07):
            add_box_bm(bm_f, size=(0.16, 0.16, H), loc=(sx, sy, H * 0.5), bevel=0.015)
            for sz in (0.10, H - 0.10):
                add_box_bm(bm_f, size=(0.20, 0.20, 0.20), loc=(sx, sy, sz), bevel=0.015)
    # Top & bottom perimeter header beams
    for sx in (-hw + 0.07, hw - 0.07):
        for sz in (0.08, H - 0.08):
            add_box_bm(bm_f, size=(0.16, L, 0.16), loc=(sx, 0.0, sz))
    for sy in (-hl + 0.07, hl - 0.07):
        for sz in (0.08, H - 0.08):
            add_box_bm(bm_f, size=(W, 0.16, 0.16), loc=(0.0, sy, sz))
    # Vertical door locking cam bars (on front doors if closed)
    if not open_doors:
        for lx in (-0.78, -0.26, 0.26, 0.78):
            add_cylinder_bm(bm_f, 0.022, 0.022, H - 0.32, segs=6, loc=(lx, -hl - 0.02, H * 0.5))
    new_mesh_obj("Container_Frame", bm_f, "pbr_dark_alloy", smooth=False, uv_scale=0.5)


def build_shipping_container():
    _build_container_common(open_doors=False)
    export_glb("shipping_container.glb")


def build_shipping_container_open():
    _build_container_common(open_doors=True)
    export_glb("shipping_container_open.glb")


# ------------------------------------------------------------------------------
# 12. SANDBAG BUNKER (4.5m W x 2.4m D x 1.35m parapet / 2.3m canopy)
#     Curved burlap sandbag wall, Czech hedgehog anti-tank cross, corrugated roof frame
# ------------------------------------------------------------------------------
def build_sandbag_bunker():
    clear_scene(arch=True)
    # --- Curved Stacked Burlap Sandbag Parapet (pbr_sandbag) ---
    bm_sb = bmesh.new()
    # 5 staggered courses curving across front & flanking wings (firing embrasure dipped at center top!)
    for row in range(5):
        z = 0.12 + row * 0.23
        n_bags = 9 if row % 2 == 0 else 8
        for i in range(n_bags):
            u = (i / max(1, n_bags - 1)) * 2.0 - 1.0  # -1..+1
            # Low central firing slit on top row
            if row == 4 and abs(u) < 0.34:
                continue
            ang = u * 1.18  # gentle C-curve wrapping 4.4m wide x 1.8m deep
            bx = math.sin(ang) * 2.15
            by = -math.cos(ang) * 1.15 + 0.55
            # Sculpted pillowy sandbag via squashed sphere/beveled box
            add_sphere_bm(
                bm_sb,
                radius=0.22,
                scale=(1.42, 0.88, 0.58),
                loc=(bx, by, z),
                rot=(0.0, 0.0, -ang),
                segs=7,
                rings=4,
            )
    new_mesh_obj("Bunker_Sandbags", bm_sb, "pbr_sandbag", smooth=True, uv_scale=1.1)

    # --- Czech Hedgehog Anti-Tank Obstacle + Corrugated Roof Frame Posts ---
    bm_m = bmesh.new()
    # Czech hedgehog on front-right flank (+1.95, -0.85)
    hx, hy, hz = 1.95, -0.85, 0.56
    for rot_h in ((0.78, 0.62, 0.0), (-0.78, 0.62, 0.2), (0.15, -0.85, 0.72)):
        add_box_bm(bm_m, size=(0.13, 0.13, 1.55), loc=(hx, hy, hz), rot=rot_h, bevel=0.015)
    # 4 corner steel pipe posts supporting corrugated firing canopy (clear height 2.15m!)
    for px, py, ph in ((-1.85, -0.25, 2.25), (1.85, -0.25, 2.25), (-1.75, 1.15, 2.02), (1.75, 1.15, 2.02)):
        add_cylinder_bm(bm_m, 0.045, 0.045, ph, segs=8, loc=(px, py, ph * 0.5))
    # Cross roof purlins
    add_box_bm(bm_m, size=(3.9, 0.08, 0.08), loc=(0.0, -0.25, 2.22))
    add_box_bm(bm_m, size=(3.7, 0.08, 0.08), loc=(0.0, 1.15, 2.00))
    # Interior steel ammo crate footrest
    add_box_bm(bm_m, size=(0.72, 0.42, 0.36), loc=(-0.6, 0.25, 0.18), rot=(0, 0, 0.18), bevel=0.02)
    new_mesh_obj("Bunker_Hardware", bm_m, "pbr_rusted_metal", smooth=False, uv_scale=0.6)

    # --- Slanted Corrugated Firing Canopy Roof ---
    bm_r = bmesh.new()
    add_box_bm(bm_r, size=(4.2, 1.85, 0.07), loc=(0.0, 0.42, 2.16), rot=(-0.15, 0.0, 0.0))
    new_mesh_obj("Bunker_Canopy", bm_r, "pbr_corrugated", smooth=False, ground_ao=False, uv_scale=0.45)

    export_glb("sandbag_bunker.glb")


# ------------------------------------------------------------------------------
# 13. CONCRETE BARRICADE (Upgraded 3.2m x 0.8m x 1.18m Tapered Jersey Profile)
# ------------------------------------------------------------------------------
def build_concrete_barricade():
    clear_scene()
    bm_c = bmesh.new()
    # Authentic highway Jersey barrier 2D cross-section in (Y, Z), extruded along X = 3.2m
    jersey_prof = [
        (-0.40, 0.00), (0.40, 0.00),
        (0.40, 0.14), (0.24, 0.34),
        (0.14, 1.16), (-0.14, 1.16),
        (-0.24, 0.34), (-0.40, 0.14),
    ]
    # Split into 2 slightly chipped halves with a battle-scarred spalled concrete block beside it
    add_prism_bm(bm_c, jersey_prof, 2.33, axis="X", loc=(-0.42, 0.0, 0.0))
    jersey_chipped = [
        (-0.40, 0.00), (0.40, 0.00),
        (0.40, 0.14), (0.24, 0.34),
        (0.16, 0.96), (-0.15, 1.08),
        (-0.24, 0.34), (-0.40, 0.14),
    ]
    add_prism_bm(bm_c, jersey_chipped, 0.84, axis="X", loc=(1.17, 0.0, 0.0))
    # Fallen battle-chipped concrete chunk at base
    add_box_bm(bm_c, size=(0.68, 0.44, 0.32), loc=(1.12, 0.42, 0.16), rot=(0.08, -0.1, 0.32), bevel=0.04)

    # Bake subtle faded amber hazard band into upper-left corner via per-vertex tint
    bm_c.verts.ensure_lookup_table()
    vtints = {}
    for i, v in enumerate(bm_c.verts):
        if v.co.z > 0.78 and (-1.45 < v.co.x < -0.55):
            vtints[i] = (1.0, 0.86, 0.56)
    new_mesh_obj("Barricade_Concrete", bm_c, "pbr_concrete", smooth=False, uv_scale=0.35, per_vert_tints=vtints)

    # Exposed protruding rusted rebar spikes
    bm_r = bmesh.new()
    _add_rebar_cluster(
        bm_r,
        [(0.82, 0.02, 1.02), (1.05, -0.04, 0.98), (1.32, 0.04, 0.94), (-0.95, 0.0, 1.14)],
        Vector((0.25, 0.1, 1.0)),
        length=0.42,
        seed=13,
    )
    new_mesh_obj("Barricade_Rebar", bm_r, "pbr_rusted_metal", smooth=False, ground_ao=False)

    export_glb("concrete_barricade.glb")


# ------------------------------------------------------------------------------
# 14. GANTRY CRANE FRAME (18m span along X x 8m D along Y x 14m H)
#     Industrial A-frame steel truss legs, overhead box girder, hoist trolley
# ------------------------------------------------------------------------------
def build_gantry_crane_frame():
    clear_scene(arch=True)
    span_x = 8.4  # legs at +/- 8.4m -> 15m clear container drive span!
    top_z = 12.6

    bm_m = bmesh.new()
    # Twin A-frame lattice steel truss legs + rail bogie wheel trucks at X = +/- 8.4m
    for side in (-1.0, 1.0):
        lx = side * span_x
        # Rail bogie wheel beam (along Y = -3.8..+3.8)
        add_box_bm(bm_m, size=(0.95, 7.6, 0.82), loc=(lx, 0.0, 0.45), bevel=0.04)
        for wy in (-3.2, -1.8, 1.8, 3.2):
            add_cylinder_bm(bm_m, 0.34, 0.34, 0.55, segs=10, loc=(lx, wy, 0.34), rot=(0, math.pi * 0.5, 0))
        # Inclined A-frame steel legs converging from Y = +/- 3.3m at base to Y = +/- 0.85m at Z = 12.2m
        for sy in (-1.0, 1.0):
            p0 = Vector((lx, sy * 3.25, 0.82))
            p1 = Vector((lx, sy * 0.85, top_z - 0.3))
            mid = (p0 + p1) * 0.5
            vec = p1 - p0
            pitch = math.atan2(vec.y, vec.z)
            add_box_bm(bm_m, size=(0.56, 0.56, vec.length), loc=mid, rot=(-pitch, 0, 0), bevel=0.03)
        # Horizontal & diagonal A-frame cross bracing
        for frac in (0.30, 0.58, 0.82):
            bz = 0.82 + frac * (top_z - 1.1)
            bw = 6.5 * (1.0 - frac * 0.72)
            add_box_bm(bm_m, size=(0.34, bw, 0.32), loc=(lx, 0.0, bz))
        add_box_bm(bm_m, size=(0.22, 4.6, 0.22), loc=(lx, 0.0, 5.2), rot=(0.68, 0, 0))
        add_box_bm(bm_m, size=(0.22, 4.6, 0.22), loc=(lx, 0.0, 5.2), rot=(-0.68, 0, 0))

    # Massive Overhead Twin Box-Truss Bridge Girders (X = -10.8..+10.8, Z = 12.2..14.0m)
    for gy in (-0.95, 0.95):
        add_box_bm(bm_m, size=(21.6, 0.52, 1.55), loc=(0.0, gy, 13.05), bevel=0.04)
    # Cross tie beams & catwalk deck
    for gx in (-10.2, -6.8, -3.4, 0.0, 3.4, 6.8, 10.2):
        add_box_bm(bm_m, size=(0.32, 2.35, 0.32), loc=(gx, 0.0, 13.75))
    add_box_bm(bm_m, size=(20.6, 0.72, 0.08), loc=(0.0, -1.52, 12.40))
    add_box_bm(bm_m, size=(20.6, 0.06, 0.06), loc=(0.0, -1.86, 13.40))

    # Overhead Hoist Trolley + Suspended Container Spreader Frame hanging at Z = 8.8m!
    tx = -1.6
    add_box_bm(bm_m, size=(2.6, 2.2, 0.85), loc=(tx, 0.0, 12.15), bevel=0.04, mat_idx=1)
    # 4 steel hoist cables down to spreader
    for cx in (-0.9, 0.9):
        for cy in (-0.7, 0.7):
            add_cylinder_bm(bm_m, 0.032, 0.032, 3.2, segs=6, loc=(tx + cx, cy, 10.4), mat_idx=1)
    # Suspended ISO container spreader frame (angled slightly as if abandoned mid-lift!)
    add_box_bm(bm_m, size=(2.6, 5.2, 0.42), loc=(tx, 0.0, 8.75), rot=(0.06, 0.04, 0.08), bevel=0.04, mat_idx=1)
    # Operator cab hung beneath right leg girder
    add_box_bm(bm_m, size=(1.9, 1.7, 2.1), loc=(6.3, -1.25, 11.2), bevel=0.04, mat_idx=1)

    new_mesh_obj("Gantry_Structure", bm_m, ["pbr_rusted_metal", "pbr_dark_alloy"], smooth=False, uv_scale=0.30)

    # Operator cab dark window glass + top amber aviation warning beacons
    bm_w = bmesh.new()
    add_box_bm(bm_w, size=(1.96, 1.76, 1.15), loc=(6.3, -1.25, 11.35))
    new_mesh_obj("Gantry_CabGlass", bm_w, "pbr_window_facade", smooth=False, ground_ao=False)

    bm_e = bmesh.new()
    for bx in (-10.4, 10.4):
        add_sphere_bm(bm_e, radius=0.16, loc=(bx, 0.0, 14.08), segs=8, rings=6)
    new_mesh_obj("Gantry_Beacons", bm_e, "pbr_emissive_amber", smooth=True, ground_ao=False)

    export_glb("gantry_crane_frame.glb")


# ------------------------------------------------------------------------------
# 15. QUARANTINE WALL SEGMENT (12m W along X x 2.2m D x 5.2m H)
#     Angled brutalist QZ blast buttresses + barbed-wire cantilever
# ------------------------------------------------------------------------------
def build_quarantine_wall_segment():
    clear_scene(arch=True)
    W = 12.0
    bm_c = bmesh.new()
    # Thick angled concrete blast wall (profile in (Y, Z), extruded along X = 12m)
    wall_prof = [
        (-0.85, 0.0), (0.85, 0.0),
        (0.75, 0.65), (0.45, 4.45),
        (-0.45, 4.45), (-0.75, 0.65),
    ]
    add_prism_bm(bm_c, wall_prof, W, axis="X", loc=(0.0, 0.0, 0.0))
    # 4 heavy angled QZ concrete blast buttresses spaced across the 12m segment
    but_prof = [
        (-1.25, 0.0), (1.25, 0.0),
        (1.05, 1.2), (0.62, 4.50),
        (-0.62, 4.50), (-1.05, 1.2),
    ]
    for bx in (-4.5, -1.5, 1.5, 4.5):
        add_prism_bm(bm_c, but_prof, 0.72, axis="X", loc=(bx, 0.0, 0.0))
    # Top coping cap beam
    add_box_bm(bm_c, size=(W + 0.05, 1.05, 0.24), loc=(0.0, 0.0, 4.52), bevel=0.03)
    new_mesh_obj("QZ_Wall_Concrete", bm_c, "pbr_concrete", smooth=False, uv_scale=0.25)

    # Top inward-angled steel barbed-wire cantilevers + concertina wire strands + floodlight mast
    bm_m = bmesh.new()
    for bx in (-5.4, -2.7, 0.0, 2.7, 5.4):
        add_box_bm(bm_m, size=(0.09, 0.10, 1.05), loc=(bx, -0.35, 4.95), rot=(0.55, 0, 0))
        add_box_bm(bm_m, size=(0.09, 0.10, 0.85), loc=(bx, 0.30, 4.88), rot=(-0.48, 0, 0))
    # 4 jagged barbed-wire strands spanning full 12m
    for wy, wz in ((-0.62, 5.32), (-0.42, 5.08), (-0.18, 4.86), (0.48, 5.18)):
        add_cylinder_bm(bm_m, 0.022, 0.022, W, segs=6, loc=(0.0, wy, wz), rot=(0, math.pi * 0.5, 0))
    # QZ steel perimeter floodlight bracket at center
    add_cylinder_bm(bm_m, 0.05, 0.04, 1.25, segs=6, loc=(0.0, 0.0, 5.0))
    add_box_bm(bm_m, size=(0.55, 0.26, 0.24), loc=(0.0, -0.22, 5.55), rot=(0.45, 0, 0), bevel=0.02)
    new_mesh_obj("QZ_Wall_Steel", bm_m, "pbr_rusted_metal", smooth=False, ground_ao=False, uv_scale=0.5)

    export_glb("quarantine_wall_segment.glb")


# ------------------------------------------------------------------------------
# 16. STREETLIGHT POLE (8.5m tall curved gooseneck arm + cobra luminaire)
# ------------------------------------------------------------------------------
def build_streetlight_pole():
    clear_scene(arch=True)
    bm = bmesh.new()
    # Concrete/cast pedestal base
    add_cylinder_bm(bm, 0.26, 0.20, 0.72, segs=8, loc=(0, 0, 0.36))
    # Tapered steel pole curving smoothly forward (-Y) into cobra gooseneck arm!
    pts = [
        Vector((0.0, 0.0, 0.65)),
        Vector((0.0, 0.0, 4.20)),
        Vector((0.0, 0.0, 6.80)),
        Vector((0.0, -0.22, 7.65)),
        Vector((0.0, -0.82, 8.22)),
        Vector((0.0, -1.62, 8.46)),
        Vector((0.0, -2.28, 8.42)),
    ]
    rads = [0.13, 0.105, 0.085, 0.075, 0.065, 0.056, 0.048]
    add_tube_path_bm(bm, pts, rads, segs=8)
    # Sculpted cobra luminaire hood
    add_box_bm(bm, size=(0.34, 0.76, 0.16), loc=(0.0, -2.55, 8.38), rot=(0.08, 0, 0), bevel=0.04)
    new_mesh_obj("Streetlight_Pole", bm, "pbr_dark_alloy", smooth=True, uv_scale=0.6)

    # Dim sodium-amber cobra lens underside
    bm_e = bmesh.new()
    add_box_bm(bm_e, size=(0.24, 0.46, 0.04), loc=(0.0, -2.58, 8.29), rot=(0.08, 0, 0))
    new_mesh_obj("Streetlight_Lens", bm_e, "pbr_emissive_amber", smooth=False, ground_ao=False)

    export_glb("streetlight_pole.glb")


# ------------------------------------------------------------------------------
# 17. TRAFFIC POLE (6.4m mast + 4.2m horizontal signal crossbar + signal boxes)
# ------------------------------------------------------------------------------
def build_traffic_pole():
    clear_scene(arch=True)
    bm = bmesh.new()
    add_cylinder_bm(bm, 0.28, 0.22, 0.65, segs=8, loc=(0, 0, 0.325))
    add_cylinder_bm(bm, 0.15, 0.10, 6.1, segs=10, loc=(0, 0, 3.65))
    # Horizontal cantilevered signal arm along +X (4.3m)
    add_cylinder_bm(bm, 0.095, 0.06, 4.35, segs=8, loc=(2.18, 0.0, 5.55), rot=(0, math.pi * 0.5, 0))
    # Diagonal strut gusset
    add_cylinder_bm(bm, 0.045, 0.045, 1.5, segs=6, loc=(0.65, 0.0, 6.02), rot=(0, -0.95, 0))

    # Twin 3-lens hanging traffic signal boxes (outer box slightly battered/dangling!)
    for sx, tilt_x, tilt_z in ((1.85, 0.0, 0.0), (3.65, 0.12, -0.22)):
        add_box_bm(bm, size=(0.34, 0.28, 0.94), loc=(sx, -0.05, 5.02), rot=(tilt_x, tilt_z, 0.0), bevel=0.025, mat_idx=1)
        # 3 visor hoods per box facing -Y
        for dz in (-0.28, 0.0, 0.28):
            add_cylinder_bm(
                bm, 0.10, 0.09, 0.16, segs=8,
                loc=(sx, -0.22, 5.02 + dz), rot=(math.pi * 0.5 + tilt_x, 0, 0), cap=False, mat_idx=1
            )
    new_mesh_obj("Traffic_Pole", bm, ["pbr_dark_alloy", "pbr_rusted_metal"], smooth=True, uv_scale=0.6)

    # Glowing amber middle signal lenses (flickered/bloomed for atmosphere!)
    bm_e = bmesh.new()
    add_sphere_bm(bm_e, radius=0.085, scale=(1.0, 0.45, 1.0), loc=(1.85, -0.19, 5.02), segs=10, rings=6)
    add_sphere_bm(bm_e, radius=0.085, scale=(1.0, 0.45, 1.0), loc=(3.65, -0.19, 5.02), segs=10, rings=6)
    new_mesh_obj("Traffic_AmberLED", bm_e, "pbr_emissive_amber", smooth=True, ground_ao=False)

    export_glb("traffic_pole.glb")


# ------------------------------------------------------------------------------
# 18. BURN BARREL (0.65m dia x 0.95m H dented 55-gal drum + glowing coal bed)
# ------------------------------------------------------------------------------
def build_burn_barrel():
    clear_scene(arch=True)
    bm = bmesh.new()
    # Sculpted 7-ring dented steel drum (hollow top rim!)
    specs = [
        (0.0, 0.0, 0.00, 0.31, 0.31),
        (0.0, 0.0, 0.06, 0.32, 0.32),
        (0.01, -0.01, 0.31, 0.335, 0.325),   # lower chime rib
        (-0.02, 0.015, 0.48, 0.305, 0.32),   # battered dent!
        (0.0, 0.0, 0.64, 0.335, 0.33),       # upper chime rib
        (0.01, 0.0, 0.93, 0.315, 0.325),     # battered top lip
        (0.0, 0.0, 0.94, 0.285, 0.285),      # inner rim fold
        (0.0, 0.0, 0.70, 0.28, 0.28),        # recessed interior wall down to coal bed
    ]
    add_elliptical_loft_bm(bm, specs, segs=14, cap_start=True, cap_end=True)
    new_mesh_obj("BurnBarrel_Drum", bm, "pbr_rusted_metal", smooth=True, uv_scale=1.0)

    # Lumpy glowing hot coal / charred timber ember bed recessed at Z = 0.72..0.88m
    bm_e = bmesh.new()
    add_sphere_bm(bm_e, radius=0.25, scale=(1.0, 1.0, 0.42), loc=(0.0, 0.0, 0.76), segs=10, rings=6)
    rng = random.Random(18)
    for _ in range(5):
        add_box_bm(
            bm_e,
            size=(0.12, 0.36, 0.09),
            loc=(rng.uniform(-0.1, 0.1), rng.uniform(-0.1, 0.1), rng.uniform(0.76, 0.85)),
            rot=(rng.uniform(-0.5, 0.5), rng.uniform(-0.5, 0.5), rng.uniform(0, 3.14)),
            bevel=0.02,
        )
    new_mesh_obj("BurnBarrel_Coals", bm_e, "pbr_emissive_amber", smooth=True, ground_ao=False)

    export_glb("burn_barrel.glb")


# ------------------------------------------------------------------------------
# 19. RUBBLE PILE (3.8m W x 3.2m D x 1.1m H fractured concrete/brick/rebar mound)
# ------------------------------------------------------------------------------
def build_rubble_pile():
    clear_scene(arch=True)
    rng = random.Random(91)

    bm = bmesh.new()
    # Feathered ash-earth base mound (mat_idx = 0: pbr_ash_earth)
    base_specs = [
        (0.0, 0.0, 0.00, 1.92, 1.62),
        (0.05, -0.05, 0.24, 1.52, 1.28),
        (-0.08, 0.06, 0.55, 1.05, 0.88),
        (-0.12, 0.04, 0.82, 0.48, 0.42),
    ]
    verts_m = add_elliptical_loft_bm(bm, base_specs, segs=12, cap_start=True, cap_end=True, mat_idx=0)
    for v in verts_m:
        if v.co.z > 0.04:
            v.co.x += rng.uniform(-0.16, 0.16)
            v.co.y += rng.uniform(-0.14, 0.14)
            v.co.z += rng.uniform(-0.06, 0.08)

    # Tumbled jagged fractured concrete slabs (mat_idx = 1: pbr_concrete)
    slabs = [
        ((1.35, 0.95, 0.24), (-0.42, -0.25, 0.62), (0.38, -0.28, 0.45)),
        ((1.15, 0.82, 0.22), (0.55, 0.22, 0.48), (-0.32, 0.42, -0.60)),
        ((0.92, 0.68, 0.28), (0.08, -0.68, 0.34), (0.45, 0.15, 0.22)),
        ((0.78, 0.58, 0.24), (-0.95, 0.45, 0.24), (-0.25, -0.35, 0.90)),
        ((0.66, 0.52, 0.26), (0.98, -0.42, 0.22), (0.20, 0.32, -0.45)),
        ((0.84, 0.62, 0.20), (-0.05, 0.58, 0.56), (-0.40, -0.18, 0.15)),
    ]
    for sz, lc, rt in slabs:
        add_box_bm(bm, size=sz, loc=lc, rot=rt, bevel=0.04, mat_idx=1)

    # Scattered brick masonry chunks (mat_idx = 2: pbr_brick_ruin)
    for _ in range(7):
        add_box_bm(
            bm,
            size=(rng.uniform(0.28, 0.52), rng.uniform(0.22, 0.42), rng.uniform(0.18, 0.32)),
            loc=(rng.uniform(-1.35, 1.35), rng.uniform(-1.1, 1.1), rng.uniform(0.12, 0.52)),
            rot=(rng.uniform(-0.6, 0.6), rng.uniform(-0.6, 0.6), rng.uniform(0, 3.14)),
            bevel=0.03,
            mat_idx=2,
        )

    # Protruding bent rusted steel rebar & pipe fragments (mat_idx = 3: pbr_rusted_metal)
    for ox, oy, oz, dx, dy, dz in (
        (-0.35, -0.15, 0.65, -0.4, -0.3, 0.85),
        (-0.10, -0.25, 0.72, 0.2, -0.5, 0.75),
        (0.45, 0.18, 0.52, 0.6, 0.25, 0.65),
        (0.18, 0.42, 0.58, -0.2, 0.55, 0.70),
    ):
        p0 = Vector((ox, oy, oz))
        p1 = p0 + Vector((dx, dy, dz)) * 0.48
        p2 = p1 + Vector((dx * 0.55, dy * 0.55, dz * 0.20))
        add_tube_path_bm(bm, [p0, p1, p2], [0.022, 0.020, 0.018], segs=5, mat_idx=3)

    new_mesh_obj(
        "Rubble_Pile",
        bm,
        ["pbr_ash_earth", "pbr_concrete", "pbr_brick_ruin", "pbr_rusted_metal"],
        smooth=False,
        uv_scale=0.45,
    )
    export_glb("rubble_pile.glb")


# ------------------------------------------------------------------------------
# 20. DEAD TREE (7.5m gnarled scorched leafless urban street tree)
# ------------------------------------------------------------------------------
def build_dead_tree():
    clear_scene(arch=True)
    bm = bmesh.new()

    # Main gnarled trunk twisting organically up to Z = 5.4m
    trunk_pts = [
        Vector((0.0, 0.0, -0.08)),
        Vector((0.04, -0.02, 0.85)),
        Vector((-0.12, 0.08, 2.05)),
        Vector((0.06, -0.06, 3.35)),
        Vector((0.18, 0.10, 4.55)),
        Vector((0.08, 0.16, 5.55)),
    ]
    trunk_r = [0.36, 0.26, 0.22, 0.18, 0.13, 0.08]
    add_tube_path_bm(bm, trunk_pts, trunk_r, segs=7)

    # 4 flaring surface root buttresses grounding the tree cleanly
    for i in range(4):
        ang = i * (math.tau / 4.0) + 0.35
        r_pts = [
            Vector((math.cos(ang) * 0.14, math.sin(ang) * 0.14, 0.65)),
            Vector((math.cos(ang) * 0.42, math.sin(ang) * 0.42, 0.16)),
            Vector((math.cos(ang) * 0.82, math.sin(ang) * 0.82, -0.05)),
        ]
        add_tube_path_bm(bm, r_pts, [0.14, 0.09, 0.035], segs=5)

    # 5 primary jagged dead limbs & 10 snapped crooked secondary twigs reaching Z=7.5m
    limbs = [
        ([Vector((-0.06, 0.04, 2.55)), Vector((-0.85, -0.52, 3.45)), Vector((-1.65, -0.88, 4.35)), Vector((-2.15, -0.75, 5.10))], [0.14, 0.10, 0.06, 0.025]),
        ([Vector((0.04, -0.04, 3.15)), Vector((0.95, -0.45, 4.10)), Vector((1.72, -0.92, 5.05)), Vector((2.28, -0.62, 5.85))], [0.13, 0.09, 0.055, 0.022]),
        ([Vector((0.14, 0.06, 3.85)), Vector((-0.55, 0.92, 4.95)), Vector((-1.25, 1.55, 6.05)), Vector((-1.55, 1.92, 6.75))], [0.12, 0.085, 0.05, 0.02]),
        ([Vector((0.16, 0.12, 4.45)), Vector((0.82, 0.78, 5.65)), Vector((1.38, 1.15, 6.70)), Vector((1.65, 1.38, 7.45))], [0.11, 0.075, 0.045, 0.018]),
        ([Vector((0.08, 0.16, 5.45)), Vector((-0.25, -0.35, 6.35)), Vector((-0.52, -0.58, 7.25)), Vector((-0.42, -0.45, 7.55))], [0.08, 0.055, 0.032, 0.015]),
    ]
    for pts, rads in limbs:
        add_tube_path_bm(bm, pts, rads, segs=6)
        # Fork 2 jagged snapped sub-twigs off each primary limb
        mid = pts[1]
        tw1 = [mid, mid + Vector((0.45, 0.55, 0.72)), mid + Vector((0.65, 0.85, 1.25))]
        add_tube_path_bm(bm, tw1, [rads[1] * 0.65, rads[1] * 0.4, 0.014], segs=5)
        mid2 = pts[2]
        tw2 = [mid2, mid2 + Vector((-0.38, 0.25, 0.65)), mid2 + Vector((-0.55, 0.48, 1.05))]
        add_tube_path_bm(bm, tw2, [rads[2] * 0.75, rads[2] * 0.45, 0.012], segs=5)

    new_mesh_obj("Dead_Tree", bm, "pbr_ash_earth", smooth=True, uv_scale=0.6, tint=(0.68, 0.66, 0.64))
    export_glb("dead_tree.glb")


# ------------------------------------------------------------------------------
# 21. ALIEN SPIRE (22m twisted obsidian monolith + 4.5m upturned blast-crater collar
#     + pulsing crimson fissures + floating obsidian rock shards)
# ------------------------------------------------------------------------------
def build_alien_spire():
    clear_scene(arch=True)
    # --- Upturned Blast-Crater Collar (4.5m radius jagged erupted concrete & ash earth!) ---
    bm_cr = bmesh.new()
    for i in range(10):
        ang = (i / 10.0) * math.tau
        r = 3.85 + (i % 2) * 0.45
        sx = math.cos(ang) * r
        sy = math.sin(ang) * r
        # Upturned fractured slab tilted outward away from monolith eruption!
        add_box_bm(
            bm_cr,
            size=(2.1, 1.85, 0.62),
            loc=(sx, sy, 0.82 + (i % 3) * 0.22),
            rot=(0.48 * math.sin(ang), -0.48 * math.cos(ang), ang),
            bevel=0.06,
            mat_idx=1 if i % 2 == 0 else 0,
        )
    new_mesh_obj("Spire_CraterCollar", bm_cr, ["pbr_ash_earth", "pbr_concrete"], smooth=False, uv_scale=0.30)

    # --- Twisted Faceted Obsidian Monolith + Burst Shards + Floating Rock Shards ---
    bm_s = bmesh.new()
    # Helically twisted 7-sided faceted monolith loft from Z=0 to Z=22.0m
    n_sides = 7
    rings = []
    for k in range(11):
        t = k / 10.0
        z = t * 22.0
        rad = (1.0 - t) ** 0.78 * 2.85 + 0.16
        twist = t * 1.45
        ring = []
        for s in range(n_sides):
            a = (s / n_sides) * math.tau + twist
            # Alternating fluted obsidian ridge depth
            flute = 1.14 if (s % 2 == 0) else 0.82
            ring.append(Vector((math.cos(a) * rad * flute, math.sin(a) * rad * flute, z)))
        rings.append(ring)
    add_loft_rings_bm(bm_s, rings, cap_start=True, cap_end=True)

    # 6 angled base obsidian buttress shards erupting around monolith
    for i in range(6):
        ang = i * (math.tau / 6.0) + 0.25
        sx = math.cos(ang) * 2.55
        sy = math.sin(ang) * 2.55
        h = 6.8 + (i % 3) * 2.4
        add_cylinder_bm(
            bm_s, 0.95, 0.10, h, segs=5,
            loc=(sx, sy, h * 0.42),
            rot=(0.24 * math.sin(ang), -0.24 * math.cos(ang), ang),
        )
    # 5 levitating floating obsidian rock shards orbiting mid-spire (Z = 8..16m)!
    for i in range(5):
        ang = i * (math.tau / 5.0) + 0.5
        r = 3.2 + (i % 2) * 0.9
        fz = 8.2 + i * 1.9
        add_cylinder_bm(
            bm_s, 0.42, 0.08, 1.85 + (i % 2) * 0.6, segs=5,
            loc=(math.cos(ang) * r, math.sin(ang) * r, fz),
            rot=(0.18, -0.14, ang),
        )
    new_mesh_obj("Spire_Shell", bm_s, "pbr_carapace", smooth=False, uv_scale=0.35)

    # --- Pulsing Crimson Energy Fissures & Helical Resonance Rings (Spire_Core) ---
    bm_v = bmesh.new()
    # 3 helical crimson glowing energy veins slicing along the monolith faces
    for v_idx in range(3):
        base_a = v_idx * (math.tau / 3.0) + 0.45
        pts = []
        rads = []
        for k in range(10):
            t = k / 9.0
            z = 1.2 + t * 18.8
            r = ((1.0 - t) ** 0.78 * 2.75 + 0.16) * 0.94
            a = base_a + t * 1.45
            pts.append(Vector((math.cos(a) * r, math.sin(a) * r, z)))
            rads.append(0.24 * (1.0 - 0.55 * t))
        add_tube_path_bm(bm_v, pts, rads, segs=5)
    # Glowing resonance collar rings
    for hz in (3.2, 7.0, 11.2, 15.2):
        rr = max(0.55, 2.35 - hz * 0.10)
        add_cylinder_bm(bm_v, rr, rr * 0.92, 0.28, segs=7, loc=(0, 0, hz), rot=(0.14, -0.10, hz * 0.2))
    new_mesh_obj("Spire_Core", bm_v, "pbr_emissive_crimson", smooth=False, ground_ao=False)

    export_glb("alien_spire.glb")


# ------------------------------------------------------------------------------
# 22. EXTRACTION HATCH (Octagonal industrial metro blast hatch w/ Valve_Wheel & Beacon_Light)
# ------------------------------------------------------------------------------
def build_extraction_hatch():
    clear_scene(arch=True)
    bm = bmesh.new()
    # Heavy octagonal concrete/steel blast collar & recessed bolted hatch plate
    add_cylinder_bm(bm, 2.20, 1.98, 0.34, segs=8, loc=(0, 0, 0.17), mat_idx=0)
    add_cylinder_bm(bm, 1.52, 1.48, 0.18, segs=8, loc=(0, 0, 0.39), mat_idx=1)
    # 8 perimeter lockdown bolt dogs around the blast lid
    for i in range(8):
        a = i * (math.tau / 8.0) + math.pi / 8.0
        add_box_bm(bm, size=(0.24, 0.16, 0.16), loc=(math.cos(a) * 1.55, math.sin(a) * 1.55, 0.44), rot=(0, 0, a), bevel=0.02, mat_idx=1)
    # Steel beacon mast + caged luminaire bracket at (1.55, -1.1) -> glTF (1.55, y, +1.1)
    add_cylinder_bm(bm, 0.085, 0.06, 2.42, segs=8, loc=(1.55, -1.1, 1.22), mat_idx=1)
    add_box_bm(bm, size=(0.36, 0.36, 0.12), loc=(1.55, -1.1, 2.32), bevel=0.02, mat_idx=1)
    new_mesh_obj("Hatch_Base", bm, ["pbr_rusted_metal", "pbr_dark_alloy"], smooth=False, uv_scale=0.5)

    # 4 Hazard bumper plates (warm ochre baked into COLOR_0!)
    bm_hz = bmesh.new()
    for ang in (0.0, math.pi * 0.5, math.pi, math.pi * 1.5):
        add_box_bm(
            bm_hz, size=(1.55, 0.28, 0.07),
            loc=(math.cos(ang) * 1.78, math.sin(ang) * 1.78, 0.36),
            rot=(0, 0, ang + math.pi * 0.5), bevel=0.015,
        )
    new_mesh_obj("Hatch_Hazard", bm_hz, "pbr_rusted_metal", smooth=False, tint=(0.98, 0.72, 0.20))

    # Rotating Valve_Wheel (pivot cleanly centered at (0, 0, 0.58) Blender -> (0, 0.58, 0) glTF!)
    bm_v = bmesh.new()
    # Central valve hub + 6 spokes + octagonal rim ring
    add_cylinder_bm(bm_v, 0.11, 0.11, 0.18, segs=10, loc=(0, 0, -0.05))
    for i in range(6):
        a = i * (math.tau / 6.0)
        add_cylinder_bm(bm_v, 0.028, 0.028, 0.44, segs=6, loc=(math.cos(a) * 0.22, math.sin(a) * 0.22, 0.0), rot=(0, math.pi * 0.5, a))
    n_rim = 12
    for i in range(n_rim):
        a = (i / n_rim) * math.tau
        add_box_bm(bm_v, size=(0.065, 0.25, 0.065), loc=(math.cos(a) * 0.44, math.sin(a) * 0.44, 0.0), rot=(0, 0, a), bevel=0.01)
    new_mesh_obj("Valve_Wheel", bm_v, "pbr_rusted_metal", location=(0.0, 0.0, 0.58), smooth=True, ground_ao=False, tint=(0.98, 0.70, 0.20))

    # Beacon_Light (glowing emerald globe)
    bm_b = bmesh.new()
    add_sphere_bm(bm_b, radius=0.18, loc=(0.0, 0.0, 0.0), segs=12, rings=8)
    new_mesh_obj("Beacon_Light", bm_b, "pbr_emissive_emerald", location=(1.55, -1.1, 2.48), smooth=True, ground_ao=False)

    export_glb("extraction_hatch.glb")


# ------------------------------------------------------------------------------
# 23. LOOT CRATE (1.12 x 0.66 x 0.52m tactical Pelican case w/ Crate_Lid pivot & Crate_LED)
# ------------------------------------------------------------------------------
def build_loot_crate():
    clear_scene(arch=True)
    # --- Lower Case Body (recessed dark interior cavity!) ---
    bm_b = bmesh.new()
    # Outer walls forming recessed interior basin (Z = 0..0.38m)
    add_box_bm(bm_b, size=(1.10, 0.64, 0.08), loc=(0, 0, 0.04), bevel=0.02)
    add_box_bm(bm_b, size=(1.10, 0.08, 0.34), loc=(0, -0.28, 0.21), bevel=0.015)
    add_box_bm(bm_b, size=(1.10, 0.08, 0.34), loc=(0, 0.28, 0.21), bevel=0.015)
    add_box_bm(bm_b, size=(0.08, 0.56, 0.34), loc=(-0.51, 0, 0.21), bevel=0.015)
    add_box_bm(bm_b, size=(0.08, 0.56, 0.34), loc=(0.51, 0, 0.21), bevel=0.015)
    # Protective vertical bumper ribs + front stainless latches & side carry handles (mat_idx=1)
    for rx in (-0.38, 0.0, 0.38):
        add_box_bm(bm_b, size=(0.08, 0.68, 0.36), loc=(rx, 0, 0.20), bevel=0.015)
    for lx in (-0.32, 0.32):
        add_box_bm(bm_b, size=(0.09, 0.05, 0.14), loc=(lx, -0.34, 0.34), bevel=0.01, mat_idx=1)
    for sx in (-0.58, 0.58):
        add_box_bm(bm_b, size=(0.05, 0.26, 0.05), loc=(sx, 0, 0.24), bevel=0.01, mat_idx=1)
    new_mesh_obj("Crate_Body", bm_b, ["pbr_polymer", "pbr_dark_alloy"], smooth=False, uv_scale=1.2)

    # --- Hinged Crate_Lid (pivot at rear hinge edge (0, +0.32, 0.38) Blender -> (0, 0.38, -0.32) glTF!) ---
    # Rotating Crate_Lid.rotation.x < 0 in Three.js swings lid UP & BACKWARD cleanly!
    bm_lid = bmesh.new()
    add_box_bm(bm_lid, size=(1.14, 0.68, 0.13), loc=(0.0, -0.32, 0.065), bevel=0.025)
    for rx in (-0.38, 0.0, 0.38):
        add_box_bm(bm_lid, size=(0.09, 0.70, 0.15), loc=(rx, -0.32, 0.075), bevel=0.015, mat_idx=1)
    new_mesh_obj("Crate_Lid", bm_lid, ["pbr_polymer", "pbr_dark_alloy"], location=(0.0, 0.32, 0.38), smooth=False, ground_ao=False, uv_scale=1.2)

    # --- Crate_LED (glowing status bar on front) ---
    bm_l = bmesh.new()
    add_box_bm(bm_l, size=(0.18, 0.04, 0.045), loc=(0.0, -0.35, 0.34))
    new_mesh_obj("Crate_LED", bm_l, "pbr_emissive_amber", smooth=False, ground_ao=False)

    export_glb("loot_crate.glb")


# ------------------------------------------------------------------------------
# 24. SUPPLY POD (2.2m x 2.2m x 2.8m dropped orbital Vanguard salvage pod)
# ------------------------------------------------------------------------------
def build_supply_pod():
    clear_scene()
    # --- Main Heat-Shielded Drop Pod Chassis (Pod_Body) ---
    bm = bmesh.new()
    # Impact scorched base heat-shield cone
    add_cylinder_bm(bm, 0.92, 1.05, 0.42, segs=6, loc=(0, 0, 0.46), mat_idx=1)
    # Main hexagonal armored salvage body
    add_cylinder_bm(bm, 0.98, 0.80, 1.65, segs=6, loc=(0, 0, 1.48), mat_idx=0)
    # Top aerodynamic parachute recovery shroud & retro-thruster pods
    add_cylinder_bm(bm, 0.78, 0.44, 0.46, segs=6, loc=(0, 0, 2.50), mat_idx=2)
    # 3 Splayed Hydraulic Impact Landing Legs (at 60, 180, 300 deg so front -Y bay stays clear!)
    for i in range(3):
        ang = math.radians(30.0 + i * 120.0)
        p0 = Vector((math.cos(ang) * 0.85, math.sin(ang) * 0.85, 0.92))
        p1 = Vector((math.cos(ang) * 1.38, math.sin(ang) * 1.38, 0.08))
        add_tube_path_bm(bm, [p0, p1], [0.10, 0.075], segs=6, mat_idx=1)
        # Foot shock pad
        add_cylinder_bm(bm, 0.24, 0.18, 0.12, segs=6, loc=(p1.x, p1.y, 0.06), mat_idx=1)
    # Top beacon antenna mast
    add_cylinder_bm(bm, 0.045, 0.025, 0.85, segs=6, loc=(0.0, 0.0, 3.05), mat_idx=1)
    new_mesh_obj("Pod_Body", bm, ["pbr_painted_chassis", "pbr_dark_alloy", "pbr_rusted_metal"], smooth=False, uv_scale=0.6, tint=(0.82, 0.86, 0.88))

    # --- Hinged Front Cargo Bay Ramp Door (Pod_Door, pivot at bottom front (0, -0.88, 0.62)) ---
    bm_d = bmesh.new()
    add_box_bm(bm_d, size=(0.82, 0.12, 1.15), loc=(0.0, 0.0, 0.58), rot=(-0.09, 0, 0), bevel=0.03)
    new_mesh_obj("Pod_Door", bm_d, "pbr_dark_alloy", location=(0.0, -0.88, 0.62), smooth=False, ground_ao=False)

    # --- Glowing Amber Drop Beacon (Pod_Beacon) ---
    bm_b = bmesh.new()
    add_sphere_bm(bm_b, radius=0.16, loc=(0.0, 0.0, 0.0), segs=12, rings=8)
    new_mesh_obj("Pod_Beacon", bm_b, "pbr_emissive_amber", location=(0.0, 0.0, 3.52), smooth=True, ground_ao=False)

    export_glb("supply_pod.glb")


# ------------------------------------------------------------------------------
# 25. FIELD TERMINAL (1.0m x 0.7m x 1.55m rugged military radio/power hack terminal)
# ------------------------------------------------------------------------------
def build_field_terminal():
    clear_scene()
    bm = bmesh.new()
    # Bolted steel floor flange & rugged pedestal housing
    add_box_bm(bm, size=(0.88, 0.64, 0.12), loc=(0, 0, 0.06), bevel=0.02, mat_idx=0)
    add_box_bm(bm, size=(0.72, 0.48, 0.88), loc=(0, 0.04, 0.52), bevel=0.03, mat_idx=0)
    # Angled tactical keypad deck shelf protruding toward -Y
    add_box_bm(bm, size=(0.78, 0.44, 0.12), loc=(0, -0.14, 0.96), rot=(0.24, 0, 0), bevel=0.02, mat_idx=1)
    # Tactile keypad clusters
    add_box_bm(bm, size=(0.46, 0.22, 0.04), loc=(-0.08, -0.18, 1.03), rot=(0.24, 0, 0), bevel=0.01, mat_idx=2)
    # Hooded weatherproof monitor enclosure cowl (Z = 1.0..1.58m)
    add_box_bm(bm, size=(0.76, 0.42, 0.56), loc=(0, 0.08, 1.28), bevel=0.03, mat_idx=0)
    # Side & top sun/rain visor hood extending forward over screen
    add_box_bm(bm, size=(0.78, 0.28, 0.06), loc=(0, -0.16, 1.55), rot=(0.12, 0, 0), bevel=0.015, mat_idx=1)
    for sx in (-0.36, 0.36):
        add_box_bm(bm, size=(0.05, 0.24, 0.50), loc=(sx, -0.14, 1.30), bevel=0.01, mat_idx=1)
    # Side radio handset & tall whip comm antenna
    add_box_bm(bm, size=(0.10, 0.16, 0.28), loc=(0.42, -0.02, 1.18), bevel=0.02, mat_idx=2)
    add_cylinder_bm(bm, 0.035, 0.012, 1.45, segs=6, loc=(-0.32, 0.22, 2.22), mat_idx=0)
    new_mesh_obj("Terminal_Body", bm, ["pbr_dark_alloy", "pbr_rusted_metal", "pbr_polymer"], smooth=False, uv_scale=0.9)

    # Glowing Cyan Hackable Monitor Screen (Terminal_Screen)
    bm_s = bmesh.new()
    add_box_bm(bm_s, size=(0.60, 0.04, 0.38), loc=(0.0, -0.13, 1.29), rot=(-0.10, 0, 0))
    new_mesh_obj("Terminal_Screen", bm_s, "pbr_emissive_cyan", smooth=False, ground_ao=False)

    # Secondary amber power status LED
    bm_a = bmesh.new()
    add_box_bm(bm_a, size=(0.08, 0.03, 0.04), loc=(0.24, -0.16, 1.03), rot=(0.24, 0, 0))
    new_mesh_obj("Terminal_LED", bm_a, "pbr_emissive_amber", smooth=False, ground_ao=False)

    export_glb("field_terminal.glb")


# ==============================================================================
# PART 4: 3 SKINNED HUMANOIDS, 5 SOCKETED WEAPONS & 6+1 TRIPOD KITS
# ==============================================================================

def _add_humanoid_base_anatomy(
    sb: SkinnedMeshBuilder,
    torso_scale_x: float = 1.0,
    torso_scale_y: float = 1.0,
    limb_scale: float = 1.0,
    fabric_tint=(0.78, 0.84, 0.76),
    trouser_tint=(0.56, 0.58, 0.54),
    gear_tint=(0.88, 0.90, 0.92),
    coat_style: str = "vanguard",
):
    """
    Build seamless sculpted anatomical torso, arms, hands, legs, combat boots, and
    3-panel split coat tail (CoatTail_B/L/R) weighted smoothly across the 24-bone rig.
    Material slot indices expected:
      0 = pbr_tactical_fabric
      1 = pbr_dark_alloy
      2 = primary emissive (visor/amber/crimson)
      3 = optional secondary emissive (emerald LED)
    """
    bm = sb.bm
    sx = torso_scale_x
    sy = torso_scale_y
    ls = limb_scale

    # --- 1. Sculpted 11-Ring Athletic Torso (Pelvis -> Higher Tapered Waist -> Sleek Chest -> Athletic Shoulder Yoke) ---
    torso_specs = [
        (0.0, 0.00, 0.85, 0.150 * sx, 0.102 * sy),   # lower pelvic seat
        (0.0, 0.00, 0.90, 0.158 * sx, 0.108 * sy),   # mid pelvis hip hinge ring
        (0.0, 0.00, 0.95, 0.164 * sx, 0.113 * sy),   # hip belt line
        (0.0, 0.00, 1.05, 0.148 * sx, 0.104 * sy),   # higher tapered athletic waist
        (0.0, -0.008, 1.15, 0.164 * sx, 0.114 * sy), # lower ribcage
        (0.0, -0.012, 1.24, 0.180 * sx, 0.123 * sy), # mid chest (~15% sleeker profile)
        (0.0, -0.010, 1.31, 0.194 * sx, 0.122 * sy), # lower clavicle / armpit transition ring
        (0.0, -0.006, 1.36, 0.204 * sx, 0.118 * sy), # upper lats / clavicle blend ring
        (0.0, 0.00, 1.41, 0.210 * sx, 0.108 * sy),   # sleeker shoulder yoke (frees UpperArm silhouette!)
        (0.0, 0.00, 1.46, 0.146 * sx, 0.098 * sy),   # trapezius / parka cowl base
        (0.0, -0.008, 1.50, 0.092, 0.089),           # neck collar
    ]
    v_torso = add_elliptical_loft_bm(bm, torso_specs, segs=14, cap_start=True, cap_end=True, mat_idx=0, squircle=0.42)

    def torso_weight_fn(co: Vector):
        z = co.z
        # Widened clavicle & shoulder-yoke cosine blend (z > 1.28, |x| > 0.12) for pinch-free across-chest arm pumps
        if z > 1.28 and abs(co.x) > 0.12:
            sh = "Shoulder_L" if co.x > 0 else "Shoulder_R"
            ua = "UpperArm_L" if co.x > 0 else "UpperArm_R"
            fx = cosine_blend(abs(co.x), 0.12, 0.212 * sx)
            fz = cosine_blend(z, 1.28, 1.415)
            f = fx * fz
            w_ua = f * 0.16 * cosine_blend(abs(co.x), 0.165 * sx, 0.212 * sx)
            w_sh = max(0.0, f * 0.62 - w_ua * 0.5)
            return {"Chest": max(0.0, 1.0 - w_sh - w_ua), sh: w_sh, ua: w_ua}
        if z >= 1.43:
            t = cosine_blend(z, 1.43, 1.50)
            return {"Chest": 1.0 - t, "Neck": t}
        if z >= 1.14:
            t = cosine_blend(z, 1.14, 1.28)
            return {"Spine": 1.0 - t, "Chest": t}
        if z >= 0.98:
            t = cosine_blend(z, 0.98, 1.11)
            return {"Pelvis": 1.0 - t, "Spine": t}
        # Lateral lower-pelvis thigh follow cushion prevents hip crease on deep 55-deg sprint/crouch flexion
        if z < 0.93 and abs(co.x) > 0.07:
            th = "Thigh_L" if co.x > 0 else "Thigh_R"
            ft = cosine_blend(0.93 - z, 0.0, 0.08) * cosine_blend(abs(co.x), 0.07, 0.152 * sx) * 0.22
            return {"Pelvis": 1.0 - ft, th: ft}
        return {"Pelvis": 1.0}

    sb.assign_custom(v_torso, torso_weight_fn, tint=fabric_tint)

    # Tactical utility belt + buckle matched to sleeker hip line (rigid Pelvis)
    v_belt = add_elliptical_loft_bm(
        bm,
        [(0.0, 0.0, 0.915, 0.172 * sx, 0.120 * sy), (0.0, 0.0, 0.98, 0.172 * sx, 0.120 * sy)],
        segs=14, cap_start=True, cap_end=True, mat_idx=1, squircle=0.48,
    )
    sb.assign_rigid(v_belt, "Pelvis", tint=gear_tint)
    v_bkl = add_box_bm(bm, size=(0.078, 0.036, 0.060), loc=(0.0, -0.123 * sy, 0.948), bevel=0.008, mat_idx=1)
    sb.assign_rigid(v_bkl, "Pelvis", tint=(0.95, 0.95, 0.95))

    # --- 2. Sculpted Sleeves, Elbows & Gloved Hands (UpperArm -> Forearm -> Hand) ---
    # Exact IK joint Z: Shoulder(1.41), UpperArm(1.40), Forearm/Elbow(1.12), Hand(0.86)
    for side, sign_x in (("R", -1.0), ("L", 1.0)):
        ax = sign_x * 0.21
        arm_specs = [
            (ax, 0.0, 0.85, 0.041 * ls, 0.039 * ls),                    # wrist cuff
            (ax, 0.0, 0.92, 0.046 * ls, 0.044 * ls),                    # lower forearm
            (ax, 0.0, 1.04, 0.054 * ls, 0.052 * ls),                    # upper forearm
            (ax, 0.0, 1.09, 0.056 * ls, 0.054 * ls),                    # elbow lower loop
            (ax, 0.0, 1.12, 0.058 * ls, 0.056 * ls),                    # elbow center hinge
            (ax, 0.0, 1.15, 0.057 * ls, 0.056 * ls),                    # elbow upper loop
            (ax, 0.0, 1.25, 0.063 * ls, 0.061 * ls),                    # bicep fullness
            (ax - sign_x * 0.005, 0.0, 1.32, 0.067 * ls, 0.065 * ls),   # lower deltoid blend ring
            (ax - sign_x * 0.014, 0.0, 1.38, 0.070 * ls, 0.068 * ls),   # deltoid shoulder cap
            (ax - sign_x * 0.036, 0.0, 1.44, 0.058 * ls, 0.056 * ls),   # upper shoulder tuck into clavicle
        ]
        v_arm = add_elliptical_loft_bm(bm, arm_specs, segs=10, cap_start=True, cap_end=True, mat_idx=0)

        # Exact hinge-centered widened cosine weights for crisp elbow & armpit/clavicle bending!
        def make_arm_w(s):
            def _fn(co: Vector):
                z = co.z
                if z >= 1.31:
                    t = cosine_blend(z, 1.31, 1.44)
                    tc = cosine_blend(z, 1.39, 1.45) * 0.18
                    w_sh = t * 0.68
                    w_ua = max(0.0, 1.0 - w_sh - tc)
                    return {f"UpperArm_{s}": w_ua, f"Shoulder_{s}": w_sh, "Chest": tc}
                if z >= 1.06:
                    t = cosine_blend(z, 1.06, 1.18)
                    return {f"Forearm_{s}": 1.0 - t, f"UpperArm_{s}": t}
                if z >= 0.84:
                    t = cosine_blend(z, 0.84, 0.90)
                    return {f"Hand_{s}": 1.0 - t, f"Forearm_{s}": t}
                return {f"Hand_{s}": 1.0}
            return _fn
        sb.assign_custom(v_arm, make_arm_w(side), tint=fabric_tint)

        # Sculpted Tactical Gloved Hand (rigid Hand_L / Hand_R)
        v_hand = add_box_bm(bm, size=(0.050 * ls, 0.086 * ls, 0.094 * ls), loc=(ax, -0.01, 0.805), bevel=0.014, mat_idx=1)
        sb.assign_rigid(v_hand, f"Hand_{side}", tint=gear_tint)
        # Thumb knuckle silhouette
        v_th = add_box_bm(bm, size=(0.030, 0.044, 0.040), loc=(ax - sign_x * 0.022, -0.047, 0.815), rot=(0.2, 0, 0), bevel=0.008, mat_idx=1)
        sb.assign_rigid(v_th, f"Hand_{side}", tint=gear_tint)
        # Sleek elbow guard pad (rigid Forearm — clear silhouette for TPS elbow drive!)
        v_ep = add_sphere_bm(bm, radius=0.052 * ls, scale=(0.84, 0.70, 1.04), loc=(ax, 0.044 * ls, 1.11), segs=8, rings=6, mat_idx=1)
        sb.assign_rigid(v_ep, f"Forearm_{side}", tint=gear_tint)

    # --- 3. Sculpted Trousers, Knees, Knee Pads & Lug-Sole Combat Boots ---
    # Exact IK joint Z: Thigh(0.91), Shin/Knee(0.48), Foot(0.08), Boot sole(0.00)
    for side, sign_x in (("R", -1.0), ("L", 1.0)):
        lx = sign_x * 0.105
        leg_specs = [
            (lx, 0.0, 0.11, 0.056 * ls, 0.060 * ls),          # bloused cuff above boot
            (lx, 0.005, 0.24, 0.062 * ls, 0.066 * ls),        # lower shin
            (lx, 0.01, 0.36, 0.070 * ls, 0.074 * ls),         # calf fullness
            (lx, 0.0, 0.45, 0.066 * ls, 0.070 * ls),          # knee lower loop
            (lx, -0.005, 0.48, 0.068 * ls, 0.072 * ls),       # knee hinge center
            (lx, 0.0, 0.51, 0.070 * ls, 0.074 * ls),          # knee upper loop
            (lx, 0.0, 0.66, 0.080 * ls, 0.084 * ls),          # mid thigh
            (lx, 0.0, 0.79, 0.086 * ls, 0.089 * ls),          # upper thigh base of hip blend
            (lx * 0.95, 0.0, 0.85, 0.089 * ls, 0.091 * ls),   # lower hip flexion ring
            (lx * 0.90, 0.0, 0.90, 0.088 * ls, 0.090 * ls),   # hip joint center ring
            (lx * 0.84, 0.0, 0.95, 0.085 * ls, 0.088 * ls),   # upper pelvic socket overlap
        ]
        v_leg = add_elliptical_loft_bm(bm, leg_specs, segs=10, cap_start=True, cap_end=True, mat_idx=0)

        def make_leg_w(s):
            def _fn(co: Vector):
                z = co.z
                # Widened hip/pelvis cosine blend (z ~ 0.80..0.95) for pinch-free 55-deg sprint & crouch flexion!
                if z >= 0.80:
                    t = cosine_blend(z, 0.80, 0.95)
                    in_seam = 1.0 - smoothstep(0.03, 0.11, abs(co.x))
                    pelvis_max = 0.54 + 0.14 * in_seam
                    wp = t * pelvis_max
                    return {f"Thigh_{s}": 1.0 - wp, "Pelvis": wp}
                if z >= 0.42:
                    t = cosine_blend(z, 0.42, 0.54)
                    return {f"Shin_{s}": 1.0 - t, f"Thigh_{s}": t}
                if z >= 0.10:
                    t = cosine_blend(z, 0.10, 0.16)
                    return {f"Foot_{s}": 1.0 - t, f"Shin_{s}": t}
                return {f"Foot_{s}": 1.0}
            return _fn
        sb.assign_custom(v_leg, make_leg_w(side), tint=trouser_tint)

        # Sculpted Tactical Knee Pad (rigid Shin)
        v_kp = add_sphere_bm(bm, radius=0.063 * ls, scale=(0.94, 0.64, 1.10), loc=(lx, -0.065 * ls, 0.48), segs=8, rings=6, mat_idx=1)
        sb.assign_rigid(v_kp, f"Shin_{side}", tint=gear_tint)

        # Lug-Sole Combat Boot (exact sole at Z=0.00, toe pointing forward along -Y!)
        v_boot_shaft = add_cylinder_bm(bm, 0.060 * ls, 0.064 * ls, 0.14, segs=10, loc=(lx, 0.0, 0.12), mat_idx=1)
        v_boot_foot = add_box_bm(bm, size=(0.102 * ls, 0.242, 0.088), loc=(lx, -0.048, 0.044), bevel=0.022, mat_idx=1)
        v_boot_toe = add_sphere_bm(bm, radius=0.050 * ls, scale=(0.95, 1.25, 0.72), loc=(lx, -0.144, 0.038), segs=8, rings=6, mat_idx=1)
        sb.assign_rigid(v_boot_shaft + v_boot_foot + v_boot_toe, f"Foot_{side}", tint=gear_tint)

    # --- 4. 3-Panel Split Waterproof Coat Tail / Poncho / Armored Tabard (CoatTail_B / L / R) ---
    # Each panel smoothly bridges waist (Pelvis) to flowing lower hem (CoatTail_*)!
    if coat_style == "vanguard":
        tail_tint = fabric_tint
        # Rear split trench flap (CoatTail_B, tucked cleanly to sleeker waist)
        b_rings = [
            [Vector((-0.132, 0.105, 0.92)), Vector((0.0, 0.122, 0.92)), Vector((0.132, 0.105, 0.92)),
             Vector((0.132, 0.088, 0.92)), Vector((0.0, 0.105, 0.92)), Vector((-0.132, 0.088, 0.92))],
            [Vector((-0.165, 0.142, 0.72)), Vector((0.0, 0.160, 0.72)), Vector((0.165, 0.142, 0.72)),
             Vector((0.165, 0.124, 0.72)), Vector((0.0, 0.142, 0.72)), Vector((-0.165, 0.124, 0.72))],
            [Vector((-0.195, 0.176, 0.46)), Vector((0.0, 0.194, 0.44)), Vector((0.195, 0.176, 0.46)),
             Vector((0.195, 0.158, 0.46)), Vector((0.0, 0.176, 0.44)), Vector((-0.195, 0.158, 0.46))],
        ]
        vb = add_loft_rings_bm(bm, b_rings, cap_start=True, cap_end=True, mat_idx=0)
        sb.assign_custom(vb, lambda co: {"CoatTail_B": cosine_blend(0.92 - co.z, 0.0, 0.18), "Pelvis": 1.0 - cosine_blend(0.92 - co.z, 0.0, 0.18)}, tint=tail_tint)
        # Left & Right side coat panels (CoatTail_L / CoatTail_R)
        for side, sgn in (("R", -1.0), ("L", 1.0)):
            s_rings = [
                [Vector((sgn * 0.144, -0.068, 0.92)), Vector((sgn * 0.160, 0.02, 0.92)), Vector((sgn * 0.136, 0.102, 0.92)),
                 Vector((sgn * 0.118, 0.102, 0.92)), Vector((sgn * 0.142, 0.02, 0.92)), Vector((sgn * 0.126, -0.068, 0.92))],
                [Vector((sgn * 0.178, -0.062, 0.72)), Vector((sgn * 0.196, 0.03, 0.72)), Vector((sgn * 0.170, 0.128, 0.72)),
                 Vector((sgn * 0.152, 0.128, 0.72)), Vector((sgn * 0.178, 0.03, 0.72)), Vector((sgn * 0.160, -0.062, 0.72))],
                [Vector((sgn * 0.212, -0.050, 0.50)), Vector((sgn * 0.230, 0.04, 0.48)), Vector((sgn * 0.204, 0.155, 0.47)),
                 Vector((sgn * 0.186, 0.155, 0.47)), Vector((sgn * 0.212, 0.04, 0.48)), Vector((sgn * 0.194, -0.050, 0.50))],
            ]
            vs = add_loft_rings_bm(bm, s_rings, cap_start=True, cap_end=True, mat_idx=0)
            sb.assign_custom(
                vs,
                lambda co, bn=f"CoatTail_{side}": {bn: cosine_blend(0.92 - co.z, 0.0, 0.18), "Pelvis": 1.0 - cosine_blend(0.92 - co.z, 0.0, 0.18)},
                tint=tail_tint,
            )

    elif coat_style == "ash_runner":
        # Tattered asymmetrical ragged poncho tails! Longer jagged left/rear hem, shredded right flap
        b_rings = [
            [Vector((-0.13, 0.10, 0.93)), Vector((0.0, 0.118, 0.93)), Vector((0.138, 0.10, 0.93)),
             Vector((0.138, 0.082, 0.93)), Vector((0.0, 0.10, 0.93)), Vector((-0.13, 0.082, 0.93))],
            [Vector((-0.165, 0.138, 0.70)), Vector((0.02, 0.165, 0.68)), Vector((0.182, 0.138, 0.72)),
             Vector((0.182, 0.120, 0.72)), Vector((0.02, 0.147, 0.68)), Vector((-0.165, 0.120, 0.70))],
            [Vector((-0.185, 0.165, 0.53)), Vector((0.035, 0.198, 0.38)), Vector((0.215, 0.182, 0.47)),
             Vector((0.215, 0.164, 0.47)), Vector((0.035, 0.180, 0.38)), Vector((-0.185, 0.147, 0.53))],
        ]
        vb = add_loft_rings_bm(bm, b_rings, cap_start=True, cap_end=True, mat_idx=0)
        sb.assign_custom(vb, lambda co: {"CoatTail_B": cosine_blend(0.93 - co.z, 0.0, 0.18), "Pelvis": 1.0 - cosine_blend(0.93 - co.z, 0.0, 0.18)}, tint=fabric_tint)
        for side, sgn, drop in (("R", -1.0, 0.60), ("L", 1.0, 0.42)):
            s_rings = [
                [Vector((sgn * 0.138, -0.072, 0.93)), Vector((sgn * 0.156, 0.02, 0.93)), Vector((sgn * 0.128, 0.10, 0.93)),
                 Vector((sgn * 0.110, 0.10, 0.93)), Vector((sgn * 0.138, 0.02, 0.93)), Vector((sgn * 0.120, -0.072, 0.93))],
                [Vector((sgn * 0.192, -0.055, drop + 0.12)), Vector((sgn * 0.218, 0.04, drop)), Vector((sgn * 0.182, 0.138, drop + 0.08)),
                 Vector((sgn * 0.164, 0.138, drop + 0.08)), Vector((sgn * 0.200, 0.04, drop)), Vector((sgn * 0.174, -0.055, drop + 0.12))],
            ]
            vs = add_loft_rings_bm(bm, s_rings, cap_start=True, cap_end=True, mat_idx=0)
            sb.assign_custom(
                vs,
                lambda co, bn=f"CoatTail_{side}": {bn: cosine_blend(0.93 - co.z, 0.0, 0.18), "Pelvis": 1.0 - cosine_blend(0.93 - co.z, 0.0, 0.18)},
                tint=fabric_tint,
            )

    elif coat_style == "iron_choir":
        # Deep crimson armored battle tabard (rear + front-low) & riveted armored thigh tassets!
        crimson_tabard = (0.86, 0.20, 0.18)
        b_rings = [
            [Vector((-0.132, 0.118, 0.92)), Vector((0.0, 0.136, 0.92)), Vector((0.132, 0.118, 0.92)),
             Vector((0.132, 0.095, 0.92)), Vector((0.0, 0.114, 0.92)), Vector((-0.132, 0.095, 0.92))],
            [Vector((-0.15, 0.146, 0.66)), Vector((0.0, 0.165, 0.66)), Vector((0.15, 0.146, 0.66)),
             Vector((0.15, 0.124, 0.66)), Vector((0.0, 0.142, 0.66)), Vector((-0.15, 0.124, 0.66))],
            [Vector((-0.135, 0.165, 0.39)), Vector((0.0, 0.175, 0.35)), Vector((0.135, 0.165, 0.39)),
             Vector((0.135, 0.142, 0.39)), Vector((0.0, 0.152, 0.35)), Vector((-0.135, 0.142, 0.39))],
        ]
        vb = add_loft_rings_bm(bm, b_rings, cap_start=True, cap_end=True, mat_idx=0)
        sb.assign_custom(vb, lambda co: {"CoatTail_B": cosine_blend(0.92 - co.z, 0.0, 0.16), "Pelvis": 1.0 - cosine_blend(0.92 - co.z, 0.0, 0.16)}, tint=crimson_tabard)
        # Side heavy armored hip tasset plates (CoatTail_L / CoatTail_R)
        for side, sgn in (("R", -1.0), ("L", 1.0)):
            vt = add_box_bm(bm, size=(0.040, 0.20, 0.32), loc=(sgn * 0.192, 0.01, 0.75), rot=(0, -sgn * 0.15, 0), bevel=0.012, mat_idx=1)
            sb.assign_custom(
                vt,
                lambda co, bn=f"CoatTail_{side}": {bn: cosine_blend(0.92 - co.z, 0.0, 0.15), "Pelvis": 1.0 - cosine_blend(0.92 - co.z, 0.0, 0.15)},
                tint=gear_tint,
            )


# ------------------------------------------------------------------------------
# 26. SURVIVOR CHARACTER (Player Metro Vanguard — 24-bone SkinnedMesh + T2/T3 Armor!)
# ------------------------------------------------------------------------------
def build_survivor_character():
    clear_scene()
    arm = create_humanoid_armature("Survivor_Armature")

    mats = ["pbr_tactical_fabric", "pbr_dark_alloy", "pbr_emissive_visor", "pbr_emissive_emerald"]
    sb = SkinnedMeshBuilder(mats)
    bm = sb.bm

    parka_tint = (0.76, 0.84, 0.74)
    trouser_tint = (0.56, 0.60, 0.56)
    gear_tint = (0.90, 0.92, 0.94)

    _add_humanoid_base_anatomy(
        sb, torso_scale_x=1.0, torso_scale_y=1.0, limb_scale=1.0,
        fabric_tint=parka_tint, trouser_tint=trouser_tint, gear_tint=gear_tint, coat_style="vanguard",
    )

    # --- Sculpted Hooded Rain-Parka Head + Dual-Filter Respirator + Cyan Panoramic Visor (rigid Head) ---
    # Deep draped parka hood framing head (crown at Z=1.80m!)
    hood_specs = [
        (0.0, 0.01, 1.48, 0.120, 0.125),
        (0.0, 0.015, 1.56, 0.144, 0.150),
        (0.0, 0.01, 1.66, 0.150, 0.158),
        (0.0, 0.015, 1.75, 0.128, 0.140),
        (0.0, 0.025, 1.81, 0.066, 0.072),
    ]
    v_hood = add_elliptical_loft_bm(bm, hood_specs, segs=14, cap_start=True, cap_end=True, mat_idx=0, squircle=0.25)
    sb.assign_rigid(v_hood, "Head", tint=parka_tint)

    # Forward brow hood peak & draped scarf cowl collar
    v_peak = add_box_bm(bm, size=(0.23, 0.115, 0.042), loc=(0.0, -0.108, 1.73), rot=(0.22, 0, 0), bevel=0.014, mat_idx=0)
    sb.assign_rigid(v_peak, "Head", tint=parka_tint)

    # Respirator half-mask + dual angled circular filter canisters (cheek left/right!)
    v_mask = add_sphere_bm(bm, radius=0.098, scale=(0.95, 1.05, 0.92), loc=(0.0, -0.074, 1.60), segs=12, rings=8, mat_idx=1)
    v_fl = add_cylinder_bm(bm, 0.034, 0.034, 0.052, segs=10, loc=(0.070, -0.142, 1.565), rot=(1.35, 0, -0.45), mat_idx=1)
    v_fr = add_cylinder_bm(bm, 0.034, 0.034, 0.052, segs=10, loc=(-0.070, -0.142, 1.565), rot=(1.35, 0, 0.45), mat_idx=1)
    sb.assign_rigid(v_mask + v_fl + v_fr, "Head", tint=gear_tint)

    # Recessed Panoramic Cyan Visor (pbr_emissive_visor, mat_idx=2)
    v_vis = add_sphere_bm(bm, radius=0.092, scale=(1.12, 0.62, 0.48), loc=(0.0, -0.125, 1.648), segs=12, rings=6, mat_idx=2)
    sb.assign_rigid(v_vis, "Head", tint=(1.0, 1.0, 1.0))

    # --- Sleek Low-Profile Tactical Chest Rig w/ 3 Mag Pouches & Shoulder Radio Mic (~17% trimmer!) ---
    v_rig = add_box_bm(bm, size=(0.292, 0.048, 0.215), loc=(0.0, -0.124, 1.245), bevel=0.015, mat_idx=1)
    v_pouches = []
    for px in (-0.092, 0.0, 0.092):
        v_pouches.extend(add_box_bm(bm, size=(0.068, 0.048, 0.135), loc=(px, -0.156, 1.20), bevel=0.010, mat_idx=1))
    # Shoulder tactical radio PTT mic on left collarbone (+X)
    v_mic = add_box_bm(bm, size=(0.042, 0.036, 0.065), loc=(0.112, -0.118, 1.38), bevel=0.007, mat_idx=1)
    # Low-profile shoulder rig straps wrapping over chest (clear of deltoid silhouette!)
    for sx in (-0.095, 0.095):
        v_pouches.extend(add_box_bm(bm, size=(0.046, 0.205, 0.026), loc=(sx, 0.0, 1.425), bevel=0.007, mat_idx=1))
    sb.assign_rigid(v_rig + v_pouches + v_mic, "Chest", tint=gear_tint)

    # --- Sleeker Athletic Survivalist Backpack (~17% slimmer so upper arms & elbow drive read cleanly in TPS!) ---
    v_bp = add_box_bm(bm, size=(0.252, 0.146, 0.355), loc=(0.0, 0.180, 1.265), bevel=0.030, mat_idx=1)
    v_bp2 = add_box_bm(bm, size=(0.202, 0.072, 0.155), loc=(0.0, 0.256, 1.19), bevel=0.018, mat_idx=0)
    # Compact rolled tarp strapped neatly under pack
    v_roll = add_cylinder_bm(bm, 0.044, 0.044, 0.255, segs=10, loc=(0.0, 0.186, 1.055), rot=(0, math.pi * 0.5, 0), mat_idx=0)
    # Flexible radio whip antenna curving slightly back
    v_ant = add_tube_path_bm(
        bm,
        [Vector((0.098, 0.195, 1.43)), Vector((0.104, 0.21, 1.66)), Vector((0.114, 0.24, 1.89))],
        [0.010, 0.0065, 0.0038],
        segs=6, mat_idx=1,
    )
    sb.assign_rigid(v_bp + v_bp2 + v_roll + v_ant, "Backpack_Bone", tint=gear_tint)

    # Pulsing Emerald Status LED on top-left corner of backpack (mat_idx=3)
    v_led = add_box_bm(bm, size=(0.038, 0.026, 0.028), loc=(-0.085, 0.256, 1.39), bevel=0.005, mat_idx=3)
    sb.assign_rigid(v_led, "Backpack_Bone", tint=(1.0, 1.0, 1.0))

    sb.build_object("Survivor_Mesh", arm, uv_scale=0.95)

    # --- Toggleable Skinned Child Mesh: Armor_Plates_T2 (Sleek Fitted Plate Carrier + Bicep Guards) ---
    sb2 = SkinnedMeshBuilder(["pbr_dark_alloy", "pbr_gunmetal"])
    v_cf = add_box_bm(sb2.bm, size=(0.288, 0.046, 0.28), loc=(0.0, -0.136, 1.27), bevel=0.016, mat_idx=1)
    v_cb = add_box_bm(sb2.bm, size=(0.272, 0.038, 0.25), loc=(0.0, 0.125, 1.27), bevel=0.014, mat_idx=1)
    sb2.assign_rigid(v_cf + v_cb, "Chest", tint=(0.88, 0.90, 0.94))
    for side, sgn in (("R", -1.0), ("L", 1.0)):
        vb = add_box_bm(sb2.bm, size=(0.040, 0.115, 0.145), loc=(sgn * 0.262, 0.0, 1.32), rot=(0, -sgn * 0.12, 0), bevel=0.012, mat_idx=0)
        sb2.assign_rigid(vb, f"UpperArm_{side}", tint=(0.86, 0.88, 0.92))
    sb2.build_object("Armor_Plates_T2", arm, uv_scale=1.0, ground_ao=False)

    # --- Toggleable Skinned Child Mesh: Armor_Carapace_T3 (Fitted Carapace Pauldrons + Throat Gorget) ---
    sb3 = SkinnedMeshBuilder(["pbr_carapace", "pbr_emissive_cyan"])
    v_gor = add_cylinder_bm(sb3.bm, 0.136, 0.118, 0.080, segs=10, loc=(0.0, -0.018, 1.465), mat_idx=0)
    v_pec = add_box_bm(sb3.bm, size=(0.33, 0.064, 0.22), loc=(0.0, -0.152, 1.30), rot=(-0.12, 0, 0), bevel=0.022, mat_idx=0)
    v_strip = add_box_bm(sb3.bm, size=(0.125, 0.018, 0.020), loc=(0.0, -0.186, 1.335), mat_idx=1)
    sb3.assign_rigid(v_gor + v_pec + v_strip, "Chest", tint=(1.0, 1.0, 1.0))
    for side, sgn in (("R", -1.0), ("L", 1.0)):
        vp = add_sphere_bm(sb3.bm, radius=0.118, scale=(0.84, 1.05, 0.84), loc=(sgn * 0.248, 0.0, 1.395), rot=(0, -sgn * 0.26, 0), segs=10, rings=7, mat_idx=0)
        sb3.assign_rigid(vp, f"UpperArm_{side}", tint=(1.0, 1.0, 1.0))
    sb3.build_object("Armor_Carapace_T3", arm, uv_scale=1.0, ground_ao=False)

    export_glb("survivor_character.glb", skinned=True)


# ------------------------------------------------------------------------------
# 27. RIVAL ASH-RUNNER (Lean Scavenger — tattered poncho, amber twin-eye mask + hose,
#     tire-tread left shoulder pad, lopsided rucksack)
# ------------------------------------------------------------------------------
def build_rival_ash_runner():
    clear_scene()
    arm = create_humanoid_armature("AshRunner_Armature")

    mats = ["pbr_tactical_fabric", "pbr_dark_alloy", "pbr_emissive_amber", "pbr_rusted_metal"]
    sb = SkinnedMeshBuilder(mats)
    bm = sb.bm

    poncho_tint = (0.96, 0.76, 0.56)   # dusty ochre/rust-tan scavenger cloth!
    trouser_tint = (0.52, 0.48, 0.44)
    gear_tint = (0.84, 0.80, 0.76)

    # Leaner athletic scavenger silhouette (0.92x shoulders & limbs)
    _add_humanoid_base_anatomy(
        sb, torso_scale_x=0.92, torso_scale_y=0.93, limb_scale=0.92,
        fabric_tint=poncho_tint, trouser_tint=trouser_tint, gear_tint=gear_tint, coat_style="ash_runner",
    )

    # --- Sleeker Draped Poncho Cape Over Shoulders (smoothly weighted across Chest + Shoulders + UpperArms) ---
    p_specs = [
        (0.015, 0.00, 1.16, 0.205, 0.144),
        (0.008, 0.00, 1.32, 0.222, 0.138),
        (0.000, 0.00, 1.45, 0.152, 0.114),
    ]
    v_poncho = add_elliptical_loft_bm(bm, p_specs, segs=12, cap_start=False, cap_end=True, mat_idx=0)

    def poncho_weight_fn(co: Vector):
        ax = abs(co.x)
        if ax > 0.10:
            sh = "Shoulder_L" if co.x > 0 else "Shoulder_R"
            ua = "UpperArm_L" if co.x > 0 else "UpperArm_R"
            t = cosine_blend(ax, 0.10, 0.22)
            return {"Chest": 1.0 - t * 0.58, sh: t * 0.42, ua: t * 0.16}
        return {"Chest": 1.0}

    sb.assign_custom(v_poncho, poncho_weight_fn, tint=poncho_tint)

    # --- Scavenger Hood + Twin-Eye Glowing Amber Gas Mask + Corrugated Hose to Hip Filter ---
    hood_specs = [
        (0.0, 0.01, 1.49, 0.112, 0.118),
        (0.0, 0.015, 1.59, 0.134, 0.142),
        (0.0, 0.02, 1.71, 0.125, 0.135),
        (0.0, 0.04, 1.79, 0.062, 0.082),
    ]
    v_h = add_elliptical_loft_bm(bm, hood_specs, segs=12, cap_start=True, cap_end=True, mat_idx=0)
    v_snout = add_cylinder_bm(bm, 0.044, 0.034, 0.105, segs=10, loc=(0.0, -0.122, 1.57), rot=(1.22, 0, 0), mat_idx=1)
    # Twin circular gas mask goggles (left & right eyes!)
    v_el = add_cylinder_bm(bm, 0.031, 0.031, 0.03, segs=10, loc=(0.045, -0.125, 1.645), rot=(math.pi * 0.5, 0, -0.22), mat_idx=2)
    v_er = add_cylinder_bm(bm, 0.031, 0.031, 0.03, segs=10, loc=(-0.045, -0.125, 1.645), rot=(math.pi * 0.5, 0, 0.22), mat_idx=2)
    sb.assign_rigid(v_h + v_snout + v_el + v_er, "Head", tint=poncho_tint)
    sb.assign_rigid(v_el + v_er, "Head", tint=(1.0, 1.0, 1.0))

    # Looped corrugated gas-mask breathing hose curving from mask snout down across chest to hip filter canister!
    hose_pts = [
        Vector((0.0, -0.150, 1.54)),
        Vector((-0.065, -0.165, 1.42)),
        Vector((-0.125, -0.148, 1.24)),
        Vector((-0.162, -0.098, 1.04)),
        Vector((-0.175, -0.02, 0.93)),
    ]
    v_hose = add_tube_path_bm(bm, hose_pts, [0.019, 0.019, 0.019, 0.019, 0.019], segs=6, mat_idx=1)
    sb.assign_vertical_chain(v_hose, [(0.95, "Pelvis"), (1.25, "Chest"), (1.55, "Head")], blend_half=0.08, tint=gear_tint)
    v_can = add_cylinder_bm(bm, 0.050, 0.050, 0.13, segs=10, loc=(-0.185, 0.0, 0.90), mat_idx=3)
    sb.assign_rigid(v_can, "Pelvis", tint=gear_tint)

    # Scavenged Tire-Tread Shoulder Pad on Left Arm (+X, UpperArm_L — trimmed ~15% for clean arm silhouette)
    v_tire = add_cylinder_bm(bm, 0.106, 0.098, 0.132, segs=10, loc=(0.232, 0.0, 1.38), rot=(0, 0.45, 0), mat_idx=1)
    sb.assign_rigid(v_tire, "UpperArm_L", tint=(0.65, 0.65, 0.68))

    # Diagonal scavenged bandolier strap across chest
    v_band = add_box_bm(bm, size=(0.052, 0.242, 0.39), loc=(0.0, 0.0, 1.24), rot=(0, 0.58, 0), bevel=0.009, mat_idx=3)
    sb.assign_rigid(v_band, "Chest", tint=gear_tint)

    # Sleeker scavenger rucksack + diagonal strapped bedroll (~16% trimmer, Backpack_Bone)
    v_pk = add_box_bm(bm, size=(0.252, 0.178, 0.38), loc=(0.024, 0.184, 1.235), rot=(0.05, -0.14, 0.08), bevel=0.042, mat_idx=0)
    v_bed = add_cylinder_bm(bm, 0.062, 0.062, 0.355, segs=10, loc=(-0.018, 0.202, 1.44), rot=(0.1, 1.32, 0.15), mat_idx=0)
    v_tin = add_cylinder_bm(bm, 0.042, 0.042, 0.125, segs=8, loc=(0.148, 0.186, 1.13), mat_idx=3)
    sb.assign_rigid(v_pk + v_bed + v_tin, "Backpack_Bone", tint=(0.78, 0.72, 0.62))

    # Wrapped cloth shin gaiters (Shin_L / Shin_R)
    for side, sgn in (("R", -1.0), ("L", 1.0)):
        vg = add_cylinder_bm(bm, 0.068, 0.074, 0.21, segs=10, loc=(sgn * 0.105, 0.0, 0.24), mat_idx=0)
        sb.assign_rigid(vg, f"Shin_{side}", tint=(0.82, 0.72, 0.58))

    sb.build_object("AshRunner_Mesh", arm, uv_scale=0.95)
    export_glb("rival_ash_runner.glb", skinned=True)


# ------------------------------------------------------------------------------
# 28. RIVAL IRON CHOIR (Broad-shouldered Armored Zealot — enclosed gothic ballistic helm,
#     crimson T-slit visor, fitted pauldrons, cuirass, crimson tabard, box ammo pack)
# ------------------------------------------------------------------------------
def build_rival_iron_choir():
    clear_scene()
    arm = create_humanoid_armature("IronChoir_Armature")

    mats = ["pbr_tactical_fabric", "pbr_dark_alloy", "pbr_emissive_crimson", "pbr_rusted_metal"]
    sb = SkinnedMeshBuilder(mats)
    bm = sb.bm

    cloth_tint = (0.48, 0.46, 0.48)
    trouser_tint = (0.44, 0.44, 0.46)
    armor_tint = (0.86, 0.88, 0.92)

    # Powerful armored zealot proportions (1.09x shoulders, 1.07x limbs — imposing yet athletic!)
    _add_humanoid_base_anatomy(
        sb, torso_scale_x=1.09, torso_scale_y=1.07, limb_scale=1.07,
        fabric_tint=cloth_tint, trouser_tint=trouser_tint, gear_tint=armor_tint, coat_style="iron_choir",
    )

    # --- Enclosed Angular Gothic Ballistic Helm + Welded Rebar Crown Crest + Crimson T-Slit Visor (Head) ---
    helm_specs = [
        (0.0, 0.00, 1.48, 0.122, 0.132),
        (0.0, -0.01, 1.58, 0.142, 0.154),
        (0.0, 0.00, 1.70, 0.138, 0.150),
        (0.0, 0.01, 1.80, 0.106, 0.122),
        (0.0, 0.015, 1.85, 0.044, 0.054),  # gothic peaked helm apex!
    ]
    v_helm = add_elliptical_loft_bm(bm, helm_specs, segs=8, cap_start=True, cap_end=True, mat_idx=1, squircle=0.45)
    # Angular armored chin/jaw faceplate & gothic median brow ridge
    v_jaw = add_box_bm(bm, size=(0.195, 0.126, 0.136), loc=(0.0, -0.094, 1.56), bevel=0.02, mat_idx=1)
    v_crest = add_box_bm(bm, size=(0.034, 0.24, 0.088), loc=(0.0, 0.0, 1.83), bevel=0.008, mat_idx=3)
    sb.assign_rigid(v_helm + v_jaw + v_crest, "Head", tint=armor_tint)

    # Iconic Glowing Crimson T-Slit Visor (horizontal brow slit + vertical nose slit, mat_idx=2)
    v_th = add_box_bm(bm, size=(0.172, 0.032, 0.030), loc=(0.0, -0.152, 1.665), bevel=0.004, mat_idx=2)
    v_tv = add_box_bm(bm, size=(0.028, 0.035, 0.112), loc=(0.0, -0.155, 1.615), bevel=0.004, mat_idx=2)
    sb.assign_rigid(v_th + v_tv, "Head", tint=(1.0, 1.0, 1.0))

    # --- Fitted Bolted Chest Cuirass + Welded Rebar Collar Gorget + Armored Groin Tasset (~15% sleeker!) ---
    v_cuir_f = add_box_bm(bm, size=(0.365, 0.098, 0.325), loc=(0.0, -0.128, 1.27), rot=(-0.10, 0, 0), bevel=0.026, mat_idx=1)
    v_cuir_b = add_box_bm(bm, size=(0.342, 0.084, 0.325), loc=(0.0, 0.118, 1.28), bevel=0.022, mat_idx=1)
    # High welded gothic armor collar guard framing helm
    v_col = add_cylinder_bm(bm, 0.178, 0.160, 0.102, segs=8, loc=(0.0, 0.008, 1.48), mat_idx=3)
    sb.assign_rigid(v_cuir_f + v_cuir_b + v_col, "Chest", tint=armor_tint)

    v_groin = add_box_bm(bm, size=(0.205, 0.068, 0.21), loc=(0.0, -0.128, 0.85), rot=(0.12, 0, 0), bevel=0.018, mat_idx=1)
    sb.assign_rigid(v_groin, "Pelvis", tint=armor_tint)

    # --- Riveted Shoulder Pauldrons (UpperArm_L/R) & Forearm Bracers (Forearm_L/R — trimmed for clean elbow read!) ---
    for side, sgn in (("R", -1.0), ("L", 1.0)):
        vp1 = add_sphere_bm(bm, radius=0.142, scale=(0.92, 1.10, 0.88), loc=(sgn * 0.258, 0.0, 1.405), rot=(0, -sgn * 0.30, 0), segs=10, rings=7, mat_idx=1)
        vp2 = add_box_bm(bm, size=(0.068, 0.188, 0.155), loc=(sgn * 0.302, 0.0, 1.32), rot=(0, -sgn * 0.16, 0), bevel=0.018, mat_idx=3)
        sb.assign_rigid(vp1 + vp2, f"UpperArm_{side}", tint=armor_tint)
        vbr = add_cylinder_bm(bm, 0.062, 0.075, 0.20, segs=8, loc=(sgn * 0.21, 0.0, 0.99), mat_idx=1)
        sb.assign_rigid(vbr, f"Forearm_{side}", tint=armor_tint)

    # --- Sleeker Armored Box Ammo-Feed Pack w/ Twin Exhaust Stacks (~16% trimmer, Backpack_Bone) ---
    v_box = add_box_bm(bm, size=(0.304, 0.188, 0.385), loc=(0.0, 0.198, 1.27), bevel=0.026, mat_idx=1)
    v_exl = add_cylinder_bm(bm, 0.036, 0.031, 0.195, segs=8, loc=(0.102, 0.206, 1.54), mat_idx=3)
    v_exr = add_cylinder_bm(bm, 0.036, 0.031, 0.195, segs=8, loc=(-0.102, 0.206, 1.54), mat_idx=3)
    sb.assign_rigid(v_box + v_exl + v_exr, "Backpack_Bone", tint=armor_tint)

    sb.build_object("IronChoir_Mesh", arm, uv_scale=0.95)
    export_glb("rival_iron_choir.glb", skinned=True)


# ==============================================================================
# 5 DISTINCT SOCKETED WEAPON GLBs (Origin = Grip_R (0,0,0), Barrel = Blender -Y -> glTF +Z)
# Every weapon exports Empties: Grip_L, Muzzle_Point, Eject_Port, Mag_Pivot
# Plus animated child meshes: Weapon_Mag (child of Mag_Pivot), Weapon_Bolt,
# Weapon_Pump (on shotgun, parent of Grip_L!), Rail_Coils (on rail!)
# ==============================================================================

# 29. WEAPON PISTOL (M9-S Rust Sidearm w/ welded suppressor & blowback slide)
def build_weapon_pistol():
    clear_scene()
    # Frame + grip + welded cylindrical baffle suppressor (origin at Grip_R!)
    bm = bmesh.new()
    # Grip centered at origin (0, 0, 0) angled slightly back (+Y)
    add_box_bm(bm, size=(0.032, 0.052, 0.115), loc=(0.0, 0.012, -0.025), rot=(-0.22, 0, 0), bevel=0.006, mat_idx=1)
    # Trigger guard
    add_box_bm(bm, size=(0.020, 0.055, 0.010), loc=(0.0, -0.045, -0.008), mat_idx=1)
    add_box_bm(bm, size=(0.020, 0.010, 0.045), loc=(0.0, -0.072, 0.015), mat_idx=1)
    # Lower receiver rail dustcover
    add_box_bm(bm, size=(0.032, 0.185, 0.034), loc=(0.0, -0.068, 0.040), bevel=0.004, mat_idx=1)
    # Welded cylindrical baffle suppressor extending forward to -Y = -0.34m!
    add_cylinder_bm(bm, 0.019, 0.019, 0.175, segs=12, loc=(0.0, -0.252, 0.065), rot=(math.pi * 0.5, 0, 0), mat_idx=0)
    # Suppressor weld baffle rings
    for wy in (-0.19, -0.25, -0.31):
        add_cylinder_bm(bm, 0.021, 0.021, 0.012, segs=12, loc=(0.0, wy, 0.065), rot=(math.pi * 0.5, 0, 0), mat_idx=0)
    new_mesh_obj("Pistol_Body", bm, ["pbr_gunmetal", "pbr_polymer"], smooth=True, ground_ao=False, uv_scale=2.0)

    # Reciprocating Slide (Weapon_Bolt) + Tritium Green 3-Dot Sights
    bm_s = bmesh.new()
    add_box_bm(bm_s, size=(0.034, 0.195, 0.036), loc=(0.0, -0.065, 0.072), bevel=0.005, mat_idx=0)
    # Tritium rear & front iron sights
    add_box_bm(bm_s, size=(0.022, 0.010, 0.010), loc=(0.0, 0.022, 0.094), mat_idx=1)
    add_box_bm(bm_s, size=(0.008, 0.010, 0.012), loc=(0.0, -0.152, 0.094), mat_idx=1)
    new_mesh_obj("Weapon_Bolt", bm_s, ["pbr_gunmetal", "pbr_emissive_emerald"], smooth=False, ground_ao=False, uv_scale=2.0)

    # Required 4 Empty sockets (Blender (x, -gz, gy) = glTF (gx, gy, gz))
    add_empty("Grip_L", location=(0.0, -0.04, -0.02))
    add_empty("Muzzle_Point", location=(0.0, -0.34, 0.065))
    add_empty("Eject_Port", location=(-0.022, -0.04, 0.072))
    mag_piv = add_empty("Mag_Pivot", location=(0.0, 0.01, -0.02))

    # Detachable Pistol Magazine (child of Mag_Pivot!)
    bm_m = bmesh.new()
    add_box_bm(bm_m, size=(0.022, 0.034, 0.108), loc=(0.0, 0.004, -0.017), rot=(-0.22, 0, 0), bevel=0.003)
    new_mesh_obj("Weapon_Mag", bm_m, "pbr_gunmetal", parent=mag_piv, smooth=False, ground_ao=False, uv_scale=2.0)

    export_glb("weapon_pistol.glb")


# 30. WEAPON CARBINE (K-47 Ash Carbine — railed receiver, folding stock, holo sight, curved mag)
def build_weapon_carbine():
    clear_scene()
    bm = bmesh.new()
    # Pistol grip at origin (0, 0, 0)
    add_box_bm(bm, size=(0.034, 0.050, 0.115), loc=(0.0, 0.010, -0.030), rot=(-0.24, 0, 0), bevel=0.006, mat_idx=1)
    # Railed upper & lower receiver
    add_box_bm(bm, size=(0.048, 0.29, 0.088), loc=(0.0, -0.095, 0.032), bevel=0.007, mat_idx=0)
    # Top Picatinny rail
    add_box_bm(bm, size=(0.026, 0.42, 0.014), loc=(0.0, -0.18, 0.080), mat_idx=0)
    # Ventilated tactical handguard
    add_box_bm(bm, size=(0.046, 0.25, 0.064), loc=(0.0, -0.34, 0.032), bevel=0.006, mat_idx=1)
    # Gas block, barrel & muzzle flash hider reaching -Y = -0.62m
    add_cylinder_bm(bm, 0.013, 0.012, 0.24, segs=10, loc=(0.0, -0.50, 0.035), rot=(math.pi * 0.5, 0, 0), mat_idx=0)
    add_cylinder_bm(bm, 0.018, 0.016, 0.055, segs=8, loc=(0.0, -0.60, 0.035), rot=(math.pi * 0.5, 0, 0), mat_idx=0)
    # Skeletal folding stock extending rearward to +Y = +0.26m
    add_box_bm(bm, size=(0.032, 0.22, 0.024), loc=(0.0, 0.155, 0.055), bevel=0.004, mat_idx=0)
    add_box_bm(bm, size=(0.028, 0.22, 0.020), loc=(0.0, 0.155, -0.012), rot=(-0.22, 0, 0), bevel=0.004, mat_idx=0)
    add_box_bm(bm, size=(0.038, 0.034, 0.118), loc=(0.0, 0.255, 0.012), bevel=0.006, mat_idx=1)
    # Holo red-dot optic housing + glowing crimson reticle dot
    add_box_bm(bm, size=(0.042, 0.075, 0.052), loc=(0.0, -0.095, 0.112), bevel=0.005, mat_idx=1)
    add_box_bm(bm, size=(0.014, 0.010, 0.014), loc=(0.0, -0.095, 0.114), mat_idx=2)
    new_mesh_obj("Carbine_Body", bm, ["pbr_gunmetal", "pbr_polymer", "pbr_emissive_crimson"], smooth=True, ground_ao=False, uv_scale=1.8)

    # Animated right-side charging handle / bolt carrier (Weapon_Bolt)
    bm_b = bmesh.new()
    add_box_bm(bm_b, size=(0.036, 0.045, 0.020), loc=(-0.028, -0.10, 0.048), bevel=0.004)
    new_mesh_obj("Weapon_Bolt", bm_b, "pbr_gunmetal", smooth=False, ground_ao=False)

    # Required 4 Empty sockets
    add_empty("Grip_L", location=(0.0, -0.27, -0.02))
    add_empty("Muzzle_Point", location=(0.0, -0.62, 0.035))
    add_empty("Eject_Port", location=(-0.032, -0.10, 0.045))
    mag_piv = add_empty("Mag_Pivot", location=(0.0, -0.16, -0.02))

    # Curved AK-style detachable magazine (child of Mag_Pivot!)
    bm_m = bmesh.new()
    add_box_bm(bm_m, size=(0.030, 0.068, 0.12), loc=(0.0, -0.01, -0.045), rot=(0.14, 0, 0), bevel=0.005)
    add_box_bm(bm_m, size=(0.029, 0.066, 0.11), loc=(0.0, -0.034, -0.145), rot=(0.34, 0, 0), bevel=0.005)
    new_mesh_obj("Weapon_Mag", bm_m, "pbr_polymer", parent=mag_piv, smooth=False, ground_ao=False, uv_scale=1.8)

    export_glb("weapon_carbine.glb")


# 31. WEAPON SHOTGUN (Viper-12 Trench — heat shroud, sliding Weapon_Pump w/ Grip_L child!)
def build_weapon_shotgun():
    clear_scene()
    bm = bmesh.new()
    # Combat pistol grip at origin (0, 0, 0) + chunky shotgun stock
    add_box_bm(bm, size=(0.038, 0.052, 0.115), loc=(0.0, 0.010, -0.030), rot=(-0.26, 0, 0), bevel=0.006, mat_idx=1)
    add_box_bm(bm, size=(0.042, 0.25, 0.105), loc=(0.0, 0.165, 0.008), rot=(-0.08, 0, 0), bevel=0.009, mat_idx=1)
    # Chunky receiver
    add_box_bm(bm, size=(0.052, 0.26, 0.088), loc=(0.0, -0.10, 0.035), bevel=0.008, mat_idx=0)
    # Heavy barrel w/ perforated heat shroud + spiked breacher choke reaching -Y = -0.58m!
    add_cylinder_bm(bm, 0.0175, 0.0175, 0.38, segs=12, loc=(0.0, -0.39, 0.048), rot=(math.pi * 0.5, 0, 0), mat_idx=0)
    add_cylinder_bm(bm, 0.025, 0.025, 0.24, segs=10, loc=(0.0, -0.34, 0.049), rot=(math.pi * 0.5, 0, 0), mat_idx=2)
    # Spiked breacher choke muzzle
    add_cylinder_bm(bm, 0.024, 0.022, 0.048, segs=8, loc=(0.0, -0.56, 0.048), rot=(math.pi * 0.5, 0, 0), mat_idx=0)
    # Under-barrel tubular magazine (coaxial inside Weapon_Pump)
    add_cylinder_bm(bm, 0.015, 0.015, 0.34, segs=10, loc=(0.0, -0.38, -0.004), rot=(math.pi * 0.5, 0, 0), mat_idx=0)
    # Ghost-ring iron sight + glowing amber bead
    add_cylinder_bm(bm, 0.015, 0.015, 0.016, segs=10, loc=(0.0, -0.04, 0.095), rot=(math.pi * 0.5, 0, 0), cap=False, mat_idx=0)
    add_sphere_bm(bm, radius=0.007, loc=(0.0, -0.54, 0.075), segs=8, rings=6, mat_idx=3)
    new_mesh_obj("Shotgun_Body", bm, ["pbr_gunmetal", "pbr_polymer", "pbr_dark_alloy", "pbr_emissive_amber"], smooth=True, ground_ao=False, uv_scale=1.8)

    # Ejection bolt door (Weapon_Bolt)
    bm_b = bmesh.new()
    add_box_bm(bm_b, size=(0.012, 0.068, 0.032), loc=(-0.027, -0.12, 0.044), bevel=0.002)
    new_mesh_obj("Weapon_Bolt", bm_b, "pbr_gunmetal", smooth=False, ground_ao=False)

    # Ribbed Sliding Weapon_Pump at Bl(0, -0.30, -0.005) -> glTF(0, -0.005, +0.30)
    # WITH Grip_L parented directly to Weapon_Pump so pumping drives Left Arm IK!!
    bm_p = bmesh.new()
    add_cylinder_bm(bm_p, 0.0285, 0.0285, 0.175, segs=10, loc=(0.0, 0.0, 0.0), rot=(math.pi * 0.5, 0, 0))
    for ry in (-0.06, -0.02, 0.02, 0.06):
        add_cylinder_bm(bm_p, 0.0345, 0.0345, 0.014, segs=10, loc=(0.0, ry, 0.0), rot=(math.pi * 0.5, 0, 0))
    pump_obj = new_mesh_obj("Weapon_Pump", bm_p, "pbr_polymer", location=(0.0, -0.30, -0.005), smooth=True, ground_ao=False, uv_scale=2.0)

    # Grip_L parented to Weapon_Pump!
    add_empty("Grip_L", location=(0.0, 0.0, -0.02), parent=pump_obj)
    add_empty("Muzzle_Point", location=(0.0, -0.58, 0.048))
    add_empty("Eject_Port", location=(-0.030, -0.12, 0.042))
    mag_piv = add_empty("Mag_Pivot", location=(0.0, -0.14, -0.02))

    # Reload shell cluster (Weapon_Mag child of Mag_Pivot)
    bm_m = bmesh.new()
    add_cylinder_bm(bm_m, 0.011, 0.011, 0.062, segs=8, loc=(0.0, 0.0, 0.0), rot=(math.pi * 0.5, 0, 0))
    new_mesh_obj("Weapon_Mag", bm_m, "pbr_emissive_crimson", parent=mag_piv, smooth=True, ground_ao=False)

    export_glb("weapon_shotgun.glb")


# 32. WEAPON DMR (M24 Longline DMR — fluted barrel, muzzle brake, bipod, sniper scope)
def build_weapon_dmr():
    clear_scene()
    bm = bmesh.new()
    # Ergonomic sniper pistol grip at origin (0, 0, 0) + cheek-riser precision stock
    add_box_bm(bm, size=(0.036, 0.052, 0.12), loc=(0.0, 0.012, -0.032), rot=(-0.22, 0, 0), bevel=0.006, mat_idx=1)
    add_box_bm(bm, size=(0.042, 0.28, 0.095), loc=(0.0, 0.175, 0.012), bevel=0.008, mat_idx=1)
    # Adjustable cheek riser pad
    add_box_bm(bm, size=(0.046, 0.13, 0.038), loc=(0.0, 0.18, 0.072), bevel=0.007, mat_idx=1)
    # Long machined receiver + free-float sleek handguard
    add_box_bm(bm, size=(0.048, 0.30, 0.082), loc=(0.0, -0.10, 0.035), bevel=0.007, mat_idx=0)
    add_box_bm(bm, size=(0.044, 0.32, 0.056), loc=(0.0, -0.39, 0.038), bevel=0.006, mat_idx=0)
    # Long precision fluted barrel + dual-baffle ported muzzle brake reaching -Y = -0.82m!
    add_cylinder_bm(bm, 0.014, 0.012, 0.30, segs=12, loc=(0.0, -0.66, 0.042), rot=(math.pi * 0.5, 0, 0), mat_idx=0)
    add_box_bm(bm, size=(0.038, 0.068, 0.026), loc=(0.0, -0.80, 0.042), bevel=0.004, mat_idx=0)
    # Folded twin bipod legs tucked neatly under front handguard
    for sx in (-0.026, 0.026):
        add_cylinder_bm(bm, 0.009, 0.008, 0.22, segs=6, loc=(sx, -0.45, -0.005), rot=(math.pi * 0.5, 0, 0), mat_idx=2)
    # Tall rail-mounted high-power optical sniper scope + glowing amber objective lens glint!
    for my in (-0.05, -0.17):
        add_box_bm(bm, size=(0.028, 0.022, 0.048), loc=(0.0, my, 0.095), mat_idx=2)
    add_cylinder_bm(bm, 0.022, 0.022, 0.24, segs=12, loc=(0.0, -0.11, 0.125), rot=(math.pi * 0.5, 0, 0), mat_idx=2)
    add_cylinder_bm(bm, 0.024, 0.032, 0.09, segs=12, loc=(0.0, -0.27, 0.125), rot=(math.pi * 0.5, 0, 0), mat_idx=2)
    add_cylinder_bm(bm, 0.026, 0.026, 0.012, segs=12, loc=(0.0, -0.315, 0.125), rot=(math.pi * 0.5, 0, 0), mat_idx=3)
    new_mesh_obj("DMR_Body", bm, ["pbr_gunmetal", "pbr_polymer", "pbr_dark_alloy", "pbr_emissive_amber"], smooth=True, ground_ao=False, uv_scale=1.8)

    # Bolt handle (Weapon_Bolt)
    bm_b = bmesh.new()
    add_cylinder_bm(bm_b, 0.008, 0.008, 0.048, segs=6, loc=(-0.036, -0.08, 0.045), rot=(0, math.pi * 0.5, 0))
    add_sphere_bm(bm_b, radius=0.013, loc=(-0.062, -0.08, 0.045), segs=8, rings=6)
    new_mesh_obj("Weapon_Bolt", bm_b, "pbr_gunmetal", smooth=True, ground_ao=False)

    # Required 4 Empty sockets
    add_empty("Grip_L", location=(0.0, -0.35, -0.015))
    add_empty("Muzzle_Point", location=(0.0, -0.82, 0.042))
    add_empty("Eject_Port", location=(-0.032, -0.10, 0.045))
    mag_piv = add_empty("Mag_Pivot", location=(0.0, -0.17, -0.02))

    # Straight 10-round precision box magazine (Weapon_Mag child of Mag_Pivot)
    bm_m = bmesh.new()
    add_box_bm(bm_m, size=(0.030, 0.078, 0.135), loc=(0.0, 0.0, -0.055), bevel=0.004)
    new_mesh_obj("Weapon_Mag", bm_m, "pbr_gunmetal", parent=mag_piv, smooth=False, ground_ao=False)

    export_glb("weapon_dmr.glb")


# 33. WEAPON RAIL (XR-9 Rail Lance — split accelerator rails, 5 glowing Rail_Coils, alien capacitor)
def build_weapon_rail():
    clear_scene()
    bm = bmesh.new()
    # Heavy thumbhole grip & shoulder stock (origin at Grip_R!)
    add_box_bm(bm, size=(0.040, 0.055, 0.125), loc=(0.0, 0.010, -0.032), rot=(-0.20, 0, 0), bevel=0.007, mat_idx=1)
    add_box_bm(bm, size=(0.048, 0.27, 0.115), loc=(0.0, 0.17, 0.015), bevel=0.009, mat_idx=1)
    # Bulky capacitor receiver housing
    add_box_bm(bm, size=(0.074, 0.36, 0.122), loc=(0.0, -0.13, 0.032), bevel=0.010, mat_idx=0)
    # Heavy Split Dual Magnetic Accelerator Rails extending to -Y = -0.92m!
    add_box_bm(bm, size=(0.026, 0.64, 0.034), loc=(-0.025, -0.60, 0.056), bevel=0.005, mat_idx=0)
    add_box_bm(bm, size=(0.026, 0.64, 0.034), loc=(0.025, -0.60, 0.056), bevel=0.005, mat_idx=0)
    add_box_bm(bm, size=(0.056, 0.62, 0.028), loc=(0.0, -0.59, -0.004), bevel=0.005, mat_idx=2)
    # Top tactical optical rangefinder scope pod
    add_box_bm(bm, size=(0.054, 0.22, 0.064), loc=(0.0, -0.16, 0.128), bevel=0.008, mat_idx=2)
    new_mesh_obj("Rail_Chassis", bm, ["pbr_gunmetal", "pbr_polymer", "pbr_carapace"], smooth=True, ground_ao=False, uv_scale=1.6)

    # 5 Sequential Glowing Cyan Accelerator Coils (Rail_Coils — emissive ramps during charge!)
    bm_c = bmesh.new()
    for ry in (-0.32, -0.44, -0.56, -0.68, -0.80):
        add_box_bm(bm_c, size=(0.068, 0.030, 0.064), loc=(0.0, ry, 0.034), bevel=0.005)
    new_mesh_obj("Rail_Coils", bm_c, "pbr_emissive_cyan", smooth=False, ground_ao=False)

    # Side thermal vent actuator (Weapon_Bolt)
    bm_b = bmesh.new()
    add_box_bm(bm_b, size=(0.016, 0.11, 0.034), loc=(-0.040, -0.16, 0.044), bevel=0.004)
    new_mesh_obj("Weapon_Bolt", bm_b, "pbr_dark_alloy", smooth=False, ground_ao=False)

    # Required 4 Empty sockets
    add_empty("Grip_L", location=(0.0, -0.40, -0.02))
    add_empty("Muzzle_Point", location=(0.0, -0.92, 0.035))
    add_empty("Eject_Port", location=(-0.042, -0.16, 0.040))
    mag_piv = add_empty("Mag_Pivot", location=(0.0, -0.18, -0.02))

    # Glowing Alien Capacitor Power Cell (Weapon_Mag child of Mag_Pivot!)
    bm_m = bmesh.new()
    add_box_bm(bm_m, size=(0.048, 0.095, 0.125), loc=(0.0, 0.0, -0.055), bevel=0.006, mat_idx=0)
    add_box_bm(bm_m, size=(0.052, 0.042, 0.075), loc=(0.0, 0.0, -0.055), mat_idx=1)
    new_mesh_obj("Weapon_Mag", bm_m, ["pbr_carapace", "pbr_emissive_cyan"], parent=mag_piv, smooth=False, ground_ao=False)

    export_glb("weapon_rail.glb")


# ==============================================================================
# UPGRADED HEAVY BIOMECHANICAL TRIPOD KITS (6 + 1 Compat Alias)
# ==============================================================================

# 34. TRIPOD HARVESTER BODY (~11.5m wide manta-skull carapace + 6 animated sub-nodes + sockets)
def build_tripod_harvester_body():
    clear_scene()

    # --- Sculpted Multi-Tier Manta-Skull Armored Carapace (Harvester_Carapace) ---
    bm_c = bmesh.new()
    # Core cranial dome sculpted sharply into a menacing swept manta-skull silhouette!
    verts_hood = add_sphere_bm(bm_c, radius=4.6, scale=(1.22, 1.38, 0.62), loc=(0.0, 0.35, 1.35), segs=16, rings=9)
    for v in verts_hood:
        # Swept angry predatory brow ridge overhanging -Y eye bay
        if v.co.y < -1.8:
            t = abs(v.co.y) - 1.8
            v.co.z -= t * 0.34
            v.co.x *= max(0.58, 1.0 - t * 0.08)
        # Tapered swept occipital dorsal spine rear (+Y)
        if v.co.y > 1.8:
            t = v.co.y - 1.8
            v.co.z += t * 0.16
            v.co.x *= max(0.55, 1.0 - t * 0.07)
        # Flared angular manta wing cowls on sides (|x| > 3.0)
        if abs(v.co.x) > 3.0:
            t = abs(v.co.x) - 3.0
            v.co.z -= t * 0.56
            v.co.y += t * 0.22
        # Central cranial keel ridge crest
        if abs(v.co.x) < 1.3 and v.co.z > 1.8:
            v.co.z += (1.3 - abs(v.co.x)) * 0.35

    # 4 overlapping angular armor ridge plates across the dorsal spine (recessed crevices for AO!)
    for i in range(4):
        w = 6.8 - i * 1.1
        y_off = -2.2 + i * 1.45
        z_off = 2.65 - i * 0.24
        add_box_bm(bm_c, size=(w, 1.55, 0.48), loc=(0.0, y_off, z_off), rot=(0.24, 0, 0), bevel=0.14)

    # Recessed downward armored brow mandible cheek plates flanking Eye_Core
    for side in (-1.0, 1.0):
        add_box_bm(bm_c, size=(1.25, 3.6, 2.35), loc=(side * 2.55, -2.85, -0.15), rot=(-0.28, -side * 0.18, side * 0.24), bevel=0.14)
        # Outer flared manta wing armor fin plates
        add_box_bm(bm_c, size=(2.6, 4.4, 0.65), loc=(side * 4.55, 0.4, 0.35), rot=(0.12, side * 0.45, -side * 0.18), bevel=0.12)
        # Rear flanking cowling shields around dorsal vent bay
        add_box_bm(bm_c, size=(1.1, 3.4, 1.35), loc=(side * 2.95, 2.85, 1.65), rot=(-0.22, -side * 0.14, -side * 0.12), bevel=0.10)

    # 3 sweeping dorsal biomechanical sensor horn spines
    for sx, sz_h, ang_y in ((-1.35, 3.2, -0.18), (0.0, 3.9, 0.0), (1.35, 3.2, 0.18)):
        add_cylinder_bm(bm_c, 0.28, 0.05, sz_h, segs=7, loc=(sx, 4.1, 3.15), rot=(-0.68, ang_y, 0.0))

    new_mesh_obj("Harvester_Carapace", bm_c, "pbr_carapace", smooth=True, ground_ao=False, uv_scale=0.35)

    # --- Heavy Mechanical Under-Chassis, Ribbed Belly Core & 3 Hip Socket Turrets (Harvester_Frame) ---
    bm_f = bmesh.new()
    # Ribbed central mechanical reactor belly drum
    add_cylinder_bm(bm_f, 3.1, 2.1, 2.5, segs=12, loc=(0.0, 0.1, -0.95), mat_idx=0)
    for rz in (-0.35, -0.95, -1.55):
        add_cylinder_bm(bm_f, 3.25 + rz * 0.35, 3.25 + rz * 0.35, 0.22, segs=12, loc=(0.0, 0.1, rz), mat_idx=1)
    # Deep Eye aperture tunnel bezel + twin secondary side optic pods
    add_cylinder_bm(bm_f, 1.68, 1.48, 1.4, segs=16, loc=(0.0, -4.45, 0.35), rot=(math.pi * 0.5, 0, 0), mat_idx=0)
    for side in (-1.0, 1.0):
        add_cylinder_bm(bm_f, 0.56, 0.46, 0.95, segs=10, loc=(side * 2.25, -4.15, 0.85), rot=(math.pi * 0.5, 0, -side * 0.22), mat_idx=1)
    # 3 Heavy Armored Hip Socket Turret Housings at glTF 30, 150, 270 deg (r=3.3m, y=-1.3m)
    for i in range(3):
        ang = math.radians(30.0 + i * 120.0)
        # glTF (cos*r, -1.3, sin*r) -> Blender (cos*r, -sin*r, -1.3)
        hx = math.cos(ang) * 3.3
        hy = -math.sin(ang) * 3.3
        add_sphere_bm(bm_f, radius=1.22, scale=(1.0, 1.0, 0.92), loc=(hx, hy, -1.25), segs=10, rings=7, mat_idx=0)
        add_cylinder_bm(bm_f, 0.78, 0.78, 1.6, segs=10, loc=(hx * 0.68, hy * 0.68, -0.85), rot=(math.pi * 0.5, 0, -ang + math.pi * 0.5), mat_idx=1)
        # Export exact Hip_Socket_0..2 Empties!
        add_empty(f"Hip_Socket_{i}", location=(hx, hy, -1.30), size=0.4)
    new_mesh_obj("Harvester_Frame", bm_f, ["pbr_dark_alloy", "pbr_gunmetal"], smooth=True, ground_ao=False, uv_scale=0.45)

    # --- 1. Scanner_Ring (notched rotary mechanical aperture bezel around Eye_Core, spins on local Z!) ---
    bm_sr = bmesh.new()
    # Ring composed of 8 notched shutter segments at r = 1.32m in XZ plane (local Y=0, facing -Y!)
    for i in range(8):
        a = (i / 8.0) * math.tau
        add_box_bm(
            bm_sr, size=(0.34, 0.36, 0.84),
            loc=(math.cos(a) * 1.32, 0.0, math.sin(a) * 1.32),
            rot=(0.0, -a, 0.0), bevel=0.0,
        )
    new_mesh_obj("Scanner_Ring", bm_sr, "pbr_gunmetal", location=(0.0, -4.92, 0.35), smooth=False, ground_ao=False)

    # --- 2. Eye_Core (multi-ring recessed cyclopean lens dome, pbr_emissive_amber) ---
    bm_e = bmesh.new()
    add_sphere_bm(bm_e, radius=1.14, scale=(1.0, 0.52, 1.0), loc=(0.0, 0.0, 0.0), segs=14, rings=9)
    # Secondary side eye glow optics included in Eye_Core mesh for coherent glow modulation
    add_sphere_bm(bm_e, radius=0.38, scale=(1.0, 0.55, 1.0), loc=(-2.25, 0.42, 0.50), segs=10, rings=6)
    add_sphere_bm(bm_e, radius=0.38, scale=(1.0, 0.55, 1.0), loc=(2.25, 0.42, 0.50), segs=10, rings=6)
    new_mesh_obj("Eye_Core", bm_e, "pbr_emissive_amber", location=(0.0, -4.98, 0.35), smooth=True, ground_ao=False)

    # --- 3. Emitter_Turret -> Emitter_Barrel -> Beam_Muzzle (gimbaled underside thermal cannon!) ---
    turret_piv = add_empty("Emitter_Turret", location=(0.0, -2.55, -1.65), size=0.35)
    bm_eb = bmesh.new()
    add_sphere_bm(bm_eb, radius=0.72, loc=(0.0, 0.0, 0.0), segs=12, rings=8, mat_idx=0)
    # Heavy twin-shrouded heat-ray cannon barrel extending forward along -Y (glTF +Z)
    add_cylinder_bm(bm_eb, 0.46, 0.32, 2.15, segs=14, loc=(0.0, -1.15, -0.08), rot=(math.pi * 0.5, 0, 0), mat_idx=1)
    add_box_bm(bm_eb, size=(0.95, 1.65, 0.34), loc=(0.0, -0.95, 0.16), bevel=0.05, mat_idx=0)
    # Glowing focusing emitter nozzle ring
    add_cylinder_bm(bm_eb, 0.36, 0.28, 0.26, segs=12, loc=(0.0, -2.18, -0.08), rot=(math.pi * 0.5, 0, 0), mat_idx=2)
    barrel_obj = new_mesh_obj(
        "Emitter_Barrel", bm_eb, ["pbr_dark_alloy", "pbr_gunmetal", "pbr_emissive_amber"],
        parent=turret_piv, smooth=True, ground_ao=False,
    )
    add_empty("Beam_Muzzle", location=(0.0, -2.32, -0.08), parent=barrel_obj, size=0.25)

    # --- 4. Vent_Core (exposed glowing white-cyan dorsal radiator coils — 3.5x Crit!) ---
    bm_vc = bmesh.new()
    for sx in (-1.15, 1.15):
        add_box_bm(bm_vc, size=(1.65, 2.25, 0.62), loc=(sx, 2.95, 1.88), rot=(-0.24, 0, 0), bevel=0.06)
        # Raised glowing radiator cooling fins
        for fy in (-0.75, -0.25, 0.25, 0.75):
            add_box_bm(bm_vc, size=(1.50, 0.18, 0.82), loc=(sx, 2.95 + fy, 2.02 - fy * 0.24), rot=(-0.24, 0, 0), bevel=0.02)
    new_mesh_obj("Vent_Core", bm_vc, "pbr_emissive_cyan", smooth=False, ground_ao=False)

    # --- 5. Hinged Dorsal Vent_Flap_L (+X) & Vent_Flap_R (-X) covering Vent_Core! ---
    # Flush at 0 deg; in Three.js open via Vent_Flap_L.rotation.z = -openRad, Vent_Flap_R.rotation.z = +openRad!
    for side, sgn in (("L", 1.0), ("R", -1.0)):
        bm_vf = bmesh.new()
        # Flap extends inward toward X=0 from hinge at outer edge X = +/- 2.35
        add_box_bm(bm_vf, size=(2.28, 2.65, 0.32), loc=(-sgn * 1.12, 0.0, 0.16), rot=(-0.24, 0, 0), bevel=0.06, mat_idx=0)
        # Inner mechanical hydraulic rib on flap underside
        add_box_bm(bm_vf, size=(1.80, 0.24, 0.20), loc=(-sgn * 1.05, 0.0, -0.02), rot=(-0.24, 0, 0), mat_idx=1)
        new_mesh_obj(
            f"Vent_Flap_{side}", bm_vf, ["pbr_carapace", "pbr_dark_alloy"],
            location=(sgn * 2.35, 2.95, 2.15), smooth=False, ground_ao=False,
        )

    # --- 6. Tendril_0..3 (4 flexible segmented underbelly harvesting conduits hanging down 3.8m) ---
    for i in range(4):
        ang = math.radians(45.0 + i * 90.0)
        tx = math.cos(ang) * 1.65
        ty = math.sin(ang) * 1.65
        bm_t = bmesh.new()
        pts = [
            Vector((0.0, 0.0, 0.0)),
            Vector((math.cos(ang) * 0.25, math.sin(ang) * 0.25, -1.1)),
            Vector((-math.cos(ang) * 0.15, -math.sin(ang) * 0.15, -2.4)),
            Vector((math.cos(ang) * 0.18, math.sin(ang) * 0.18, -3.7)),
        ]
        add_tube_path_bm(bm_t, pts, [0.16, 0.13, 0.10, 0.045], segs=8)
        new_mesh_obj(f"Tendril_{i}", bm_t, "pbr_dark_alloy", location=(tx, ty, -1.85), smooth=True, ground_ao=False)

    export_glb("tripod_harvester_body.glb")


# 35. TRIPOD STALKER BODY (~2.8m agile arachnid-predator recon hunter w/ swiveling Head_Pivot!)
def build_tripod_stalker_body():
    clear_scene()

    # --- Predator Thorax Carapace & Frame ---
    bm_c = bmesh.new()
    verts_th = add_sphere_bm(bm_c, radius=1.18, scale=(1.02, 1.35, 0.56), loc=(0.0, 0.25, 0.22), segs=16, rings=10)
    for v in verts_th:
        if v.co.y > 0.6:
            v.co.x *= 0.82
            v.co.z += (v.co.y - 0.6) * 0.14
    # Swept layered carapace dorsal plates
    add_box_bm(bm_c, size=(1.65, 1.45, 0.34), loc=(0.0, 0.25, 0.56), rot=(0.16, 0, 0), bevel=0.08)
    # Twin long telemetry whip antennae sweeping back (+Y)
    for side in (-1.0, 1.0):
        add_cylinder_bm(bm_c, 0.055, 0.014, 2.25, segs=6, loc=(side * 0.48, 1.65, 1.12), rot=(-0.72, 0, -side * 0.14))
    new_mesh_obj("Stalker_Carapace", bm_c, "pbr_carapace", smooth=True, ground_ao=False, uv_scale=0.6)

    bm_f = bmesh.new()
    add_cylinder_bm(bm_f, 0.78, 0.58, 0.72, segs=12, loc=(0.0, 0.1, -0.32), mat_idx=0)
    # 3 Hip Socket Housings + Empties Hip_Socket_0..2 at glTF 30, 150, 270 deg (r=0.95m, y=-0.35m)
    for i in range(3):
        ang = math.radians(30.0 + i * 120.0)
        hx = math.cos(ang) * 0.95
        hy = -math.sin(ang) * 0.95
        add_sphere_bm(bm_f, radius=0.34, loc=(hx, hy, -0.32), segs=10, rings=7, mat_idx=0)
        add_empty(f"Hip_Socket_{i}", location=(hx, hy, -0.35), size=0.18)
    new_mesh_obj("Stalker_Frame", bm_f, ["pbr_dark_alloy", "pbr_gunmetal"], smooth=True, ground_ao=False)

    # --- Independently Swiveling Stalker_Head_Pivot (scans +/-35 deg, tilts skyward +48 deg on Shriek!) ---
    head_piv = add_empty("Stalker_Head_Pivot", location=(0.0, -0.62, 0.12), size=0.22)

    bm_hd = bmesh.new()
    # Angular predator head cowl + forward sensor mandibles
    add_box_bm(bm_hd, size=(1.35, 1.15, 0.56), loc=(0.0, -0.45, 0.08), rot=(0.14, 0, 0), bevel=0.10, mat_idx=0)
    for side in (-1.0, 1.0):
        add_box_bm(bm_hd, size=(0.28, 1.05, 0.38), loc=(side * 0.62, -0.82, -0.10), rot=(-0.15, 0, side * 0.16), bevel=0.05, mat_idx=0)
    add_cylinder_bm(bm_hd, 0.48, 0.42, 0.52, segs=16, loc=(0.0, -0.92, -0.02), rot=(math.pi * 0.5, 0, 0), mat_idx=1)
    new_mesh_obj("Stalker_Head_Mesh", bm_hd, ["pbr_carapace", "pbr_dark_alloy"], parent=head_piv, smooth=True, ground_ao=False)

    # Child Scanner_Ring (rotates around local Z) & Eye_Core (pbr_emissive_crimson)
    bm_sr = bmesh.new()
    for i in range(6):
        a = (i / 6.0) * math.tau
        add_box_bm(bm_sr, size=(0.12, 0.14, 0.30), loc=(math.cos(a) * 0.44, 0.0, math.sin(a) * 0.44), rot=(0, -a, 0), bevel=0.02)
    new_mesh_obj("Scanner_Ring", bm_sr, "pbr_gunmetal", location=(0.0, -1.16, -0.02), parent=head_piv, smooth=False, ground_ao=False)

    bm_e = bmesh.new()
    add_sphere_bm(bm_e, radius=0.35, scale=(1.0, 0.55, 1.0), loc=(0.0, 0.0, 0.0), segs=14, rings=9)
    new_mesh_obj("Eye_Core", bm_e, "pbr_emissive_crimson", location=(0.0, -1.18, -0.02), parent=head_piv, smooth=True, ground_ao=False)

    # Dual Underslung Recoiling Plasma Barrels (Barrel_L (+X) & Barrel_R (-X), children of Stalker_Head_Pivot!)
    for side, sgn in (("L", 1.0), ("R", -1.0)):
        bm_bl = bmesh.new()
        add_cylinder_bm(bm_bl, 0.10, 0.075, 1.05, segs=10, loc=(0.0, -0.45, 0.0), rot=(math.pi * 0.5, 0, 0), mat_idx=0)
        add_cylinder_bm(bm_bl, 0.11, 0.09, 0.16, segs=10, loc=(0.0, -0.96, 0.0), rot=(math.pi * 0.5, 0, 0), mat_idx=1)
        new_mesh_obj(
            f"Barrel_{side}", bm_bl, ["pbr_gunmetal", "pbr_emissive_crimson"],
            location=(sgn * 0.56, -0.35, -0.34), parent=head_piv, smooth=True, ground_ao=False,
        )

    # Flaring Dorsal Heat-Fins (Vent_Flap_L / Vent_Flap_R)
    for side, sgn in (("L", 1.0), ("R", -1.0)):
        bm_vf = bmesh.new()
        add_box_bm(bm_vf, size=(0.76, 1.05, 0.14), loc=(-sgn * 0.36, 0.0, 0.06), rot=(-0.18, 0, 0), bevel=0.03)
        new_mesh_obj(f"Vent_Flap_{side}", bm_vf, "pbr_carapace", location=(sgn * 0.92, 0.65, 0.52), smooth=False, ground_ao=False)

    # Rear Cryo-Battery Weakpoint (WeakPoint_Core — interrupts Shriek & triggers mini-EMP!)
    bm_wp = bmesh.new()
    add_cylinder_bm(bm_wp, 0.34, 0.34, 0.92, segs=12, loc=(0.0, 0.0, 0.0), rot=(0, math.pi * 0.5, 0))
    new_mesh_obj("WeakPoint_Core", bm_wp, "pbr_emissive_amber", location=(0.0, 1.56, 0.22), smooth=True, ground_ao=False)

    export_glb("tripod_stalker_body.glb")


# 36. TRIPOD LEG UPPER (0 -> -1 along glTF Y == Blender Z; heavy armored femur + chrome pistons)
def build_tripod_leg_upper():
    clear_scene()
    bm = bmesh.new()
    # Thick tapered biomechanical femur core (r = 0.42 -> 0.28 along z = 0 -> -1.0)
    femur_specs = [
        (0.0, 0.0, 0.00, 0.42, 0.40),
        (0.0, -0.04, -0.22, 0.44, 0.42),
        (0.0, -0.02, -0.52, 0.36, 0.34),
        (0.0, 0.0, -0.82, 0.30, 0.30),
        (0.0, 0.0, -1.00, 0.28, 0.28),
    ]
    add_elliptical_loft_bm(bm, femur_specs, segs=12, cap_start=True, cap_end=True, mat_idx=0, squircle=0.35)
    # Sculpted curved outer armored cowling shield (faces outward -Y -> glTF +Z)
    add_box_bm(bm, size=(0.56, 0.24, 0.78), loc=(0.0, -0.34, -0.46), rot=(0.08, 0, 0), bevel=0.06, mat_idx=0)
    # Hip & knee armored collar cuffs (strictly inside z in [-1.00, 0.00]!)
    add_cylinder_bm(bm, 0.45, 0.43, 0.10, segs=12, loc=(0.0, 0.0, -0.05), mat_idx=1)
    add_cylinder_bm(bm, 0.32, 0.30, 0.10, segs=12, loc=(0.0, 0.0, -0.95), mat_idx=1)
    # Ribbed inner dark biomechanical tendon conduit running along rear (+Y)
    add_cylinder_bm(bm, 0.13, 0.10, 0.88, segs=8, loc=(0.0, 0.34, -0.50), mat_idx=1)
    for tz in (-0.22, -0.40, -0.58, -0.76):
        add_cylinder_bm(bm, 0.16, 0.16, 0.055, segs=8, loc=(0.0, 0.34, tz), mat_idx=1)
    # Dual shiny chrome hydraulic piston rods flanking femur (mat_idx = 2: pbr_gunmetal)
    for sx in (-0.36, 0.36):
        add_cylinder_bm(bm, 0.085, 0.085, 0.44, segs=10, loc=(sx, 0.16, -0.26), mat_idx=1)
        add_cylinder_bm(bm, 0.052, 0.052, 0.88, segs=10, loc=(sx, 0.16, -0.52), mat_idx=2)

    new_mesh_obj("Leg_Upper", bm, ["pbr_carapace", "pbr_dark_alloy", "pbr_gunmetal"], smooth=True, ground_ao=False, uv_scale=1.2)
    export_glb("tripod_leg_upper.glb")


# 37. TRIPOD LEG LOWER (0 -> -1 along glTF Y == Blender Z; armored shin + rear damper)
def build_tripod_leg_lower():
    clear_scene()
    bm = bmesh.new()
    # Sleeker tapered armored shin (r = 0.30 -> 0.16 along z = 0 -> -1.0)
    shin_specs = [
        (0.0, 0.0, 0.00, 0.30, 0.30),
        (0.0, -0.04, -0.24, 0.32, 0.28),
        (0.0, -0.02, -0.58, 0.23, 0.22),
        (0.0, 0.0, -0.88, 0.18, 0.18),
        (0.0, 0.0, -1.00, 0.16, 0.16),
    ]
    add_elliptical_loft_bm(bm, shin_specs, segs=12, cap_start=True, cap_end=True, mat_idx=0, squircle=0.3)
    # Angular armored front shin greave blade
    add_box_bm(bm, size=(0.34, 0.18, 0.72), loc=(0.0, -0.24, -0.44), rot=(0.06, 0, 0), bevel=0.05, mat_idx=0)
    # Rear heavy shock-absorber hydraulic damper cylinder + chrome rod
    add_cylinder_bm(bm, 0.10, 0.10, 0.46, segs=10, loc=(0.0, 0.26, -0.30), mat_idx=1)
    add_cylinder_bm(bm, 0.058, 0.058, 0.86, segs=10, loc=(0.0, 0.26, -0.54), mat_idx=2)
    # Ankle stabilizer cuff at z = -0.95
    add_cylinder_bm(bm, 0.24, 0.20, 0.10, segs=10, loc=(0.0, 0.0, -0.95), mat_idx=1)

    new_mesh_obj("Leg_Lower", bm, ["pbr_carapace", "pbr_dark_alloy", "pbr_gunmetal"], smooth=True, ground_ao=False, uv_scale=1.2)
    export_glb("tripod_leg_lower.glb")


# 38. TRIPOD KNEE JOINT (Armored hinge drum + overlapping knee shield + glowing Knee_Core weakpoint!)
def build_tripod_knee_joint():
    clear_scene()
    bm = bmesh.new()
    # Heavy horizontal armored hinge drum centered at origin
    add_cylinder_bm(bm, 0.46, 0.46, 1.05, segs=14, loc=(0.0, 0.0, 0.0), rot=(0, math.pi * 0.5, 0), mat_idx=1)
    # Twin side bolt endcaps
    for sx in (-0.54, 0.54):
        add_cylinder_bm(bm, 0.34, 0.26, 0.16, segs=8, loc=(sx, 0.0, 0.0), rot=(0, math.pi * 0.5, 0), mat_idx=2)
    # Floating curved overlapping knee armor cowling shield protecting front (-Y -> glTF +Z)
    add_box_bm(bm, size=(0.94, 0.32, 1.18), loc=(0.0, -0.52, 0.08), rot=(0.18, 0, 0), bevel=0.10, mat_idx=0)
    add_box_bm(bm, size=(0.74, 0.24, 0.68), loc=(0.0, -0.66, 0.48), rot=(-0.22, 0, 0), bevel=0.08, mat_idx=0)
    new_mesh_obj("Knee_Armor", bm, ["pbr_carapace", "pbr_dark_alloy", "pbr_gunmetal"], smooth=True, ground_ao=False)

    # Glowing Amber Hydraulic Actuator Core (targetable Knee Weakpoint!)
    bm_k = bmesh.new()
    add_cylinder_bm(bm_k, 0.26, 0.26, 1.18, segs=12, loc=(0.0, 0.22, 0.0), rot=(0, math.pi * 0.5, 0))
    add_sphere_bm(bm_k, radius=0.28, loc=(0.0, -0.34, -0.32), segs=10, rings=8)
    new_mesh_obj("Knee_Core", bm_k, "pbr_emissive_amber", smooth=True, ground_ao=False)

    export_glb("tripod_knee_joint.glb")


# 39. TRIPOD FOOT CLAW (2.8m total spread at unit scale; central hydraulic pad + 3 articulated Claw_0..2!)
def build_tripod_foot_claw():
    clear_scene()
    # Central hexagonal hydraulic stomp pad & ankle socket (ground sole at Z = 0.0!)
    bm = bmesh.new()
    add_cylinder_bm(bm, 0.62, 0.54, 0.24, segs=6, loc=(0.0, 0.0, 0.12), mat_idx=1)
    add_cylinder_bm(bm, 0.46, 0.36, 0.34, segs=8, loc=(0.0, 0.0, 0.38), mat_idx=0)
    # Hydraulic ankle stabilizer pistons
    for i in range(3):
        a = math.radians(i * 120.0 + 60.0)
        add_cylinder_bm(bm, 0.065, 0.065, 0.36, segs=8, loc=(math.cos(a) * 0.42, math.sin(a) * 0.42, 0.36), mat_idx=2)
    new_mesh_obj("Foot_Pad", bm, ["pbr_carapace", "pbr_dark_alloy", "pbr_gunmetal"], smooth=True, ground_ao=True)

    # 3 Articulated Claw Toes (Claw_Mount_i holds azimuth Ry = i*120 deg; child Claw_i has
    # EXACT identity rest rotation (0,0,0,1) extending along local -Y -> glTF +Z so
    # Claw_i.rotation.x > 0 clenches every toe cleanly inward/downward!)
    for i in range(3):
        ang = math.radians(i * 120.0)
        # Mount sits at radial edge r=0.45m, z=0.26m, rotated so local -Y points radially outward!
        mx = math.sin(ang) * 0.45
        my = -math.cos(ang) * 0.45
        mount = add_empty(f"Claw_Mount_{i}", location=(mx, my, 0.26), rotation=(0.0, 0.0, ang), size=0.15)

        bm_cl = bmesh.new()
        # Curved armored proximal talon segment extending from y=0 to y=-0.95 (total foot radius ~1.4m => 2.8m spread!)
        add_box_bm(bm_cl, size=(0.32, 0.56, 0.22), loc=(0.0, -0.26, 0.02), rot=(0.14, 0, 0), bevel=0.04, mat_idx=0)
        # Tapered metallic ground-digging talon tip touching Z = -0.26 (ground level Z=0!)
        talon_prof = [
            (-0.48, 0.10), (-0.98, -0.14), (-1.04, -0.26),
            (-0.72, -0.26), (-0.42, -0.12),
        ]
        add_prism_bm(bm_cl, talon_prof, 0.24, axis="X", loc=(0.0, 0.0, 0.0), mat_idx=1)
        new_mesh_obj(
            f"Claw_{i}", bm_cl, ["pbr_carapace", "pbr_gunmetal"],
            parent=mount, smooth=False, ground_ao=False,
        )

    export_glb("tripod_foot_claw.glb")


# 40 (Compat Alias). TRIPOD LEG SEGMENT (lean zero-embedded-texture upgraded heavy leg strut)
def build_tripod_leg_segment():
    clear_scene()
    bm = bmesh.new()
    add_cylinder_bm(bm, 0.34, 0.22, 1.0, segs=12, loc=(0.0, 0.0, -0.50), mat_idx=0)
    add_box_bm(bm, size=(0.44, 0.22, 0.76), loc=(0.0, -0.24, -0.48), bevel=0.05, mat_idx=0)
    add_cylinder_bm(bm, 0.36, 0.34, 0.10, segs=10, loc=(0.0, 0.0, -0.05), mat_idx=1)
    add_cylinder_bm(bm, 0.26, 0.24, 0.10, segs=10, loc=(0.0, 0.0, -0.95), mat_idx=1)
    for sx in (-0.28, 0.28):
        add_cylinder_bm(bm, 0.048, 0.048, 0.88, segs=8, loc=(sx, 0.14, -0.50), mat_idx=2)
    new_mesh_obj("Leg_Segment", bm, ["pbr_carapace", "pbr_dark_alloy", "pbr_gunmetal"], smooth=True, ground_ao=False)
    export_glb("tripod_leg_segment.glb")


# ==============================================================================
# 7. OPEN-WORLD NEIGHBORHOOD ARCHITECTURE & STREET LANDMARKS (6 NEW ASSETS)
#    All coordinates authored directly in glTF Y-up space via _gltf_box/_gltf_strut
#    (glTF (gx, gy, gz) <-> Blender (gx, -gz, gy)) for pixel-exact collider parity!
# ==============================================================================

def _gltf_box(
    bm: bmesh.types.BMesh,
    x0: float, x1: float,
    y0: float, y1: float,
    z0: float, z1: float,
    rot=(0.0, 0.0, 0.0),
    bevel: float = 0.0,
    mat_idx: int = 0,
):
    """Create a box from exact glTF (X, Y-up, Z) bounds [x0..x1] x [y0..y1] x [z0..z1]."""
    cx = (x0 + x1) * 0.5
    cy = -(z0 + z1) * 0.5
    cz = (y0 + y1) * 0.5
    return add_box_bm(
        bm,
        size=(abs(x1 - x0), abs(z1 - z0), abs(y1 - y0)),
        loc=(cx, cy, cz),
        rot=rot,
        bevel=bevel,
        mat_idx=mat_idx,
    )


def _gltf_cyl(
    bm: bmesh.types.BMesh,
    r1: float,
    r2: float,
    depth: float,
    gx: float,
    gy: float,
    gz: float,
    segs: int = 8,
    rot=(0.0, 0.0, 0.0),
    cap: bool = True,
    mat_idx: int = 0,
):
    """Create a cylinder centered at glTF (gx, gy, gz)."""
    return add_cylinder_bm(
        bm, r1, r2, depth, segs=segs, loc=(gx, -gz, gy), rot=rot, cap=cap, mat_idx=mat_idx
    )


def _gltf_strut(
    bm: bmesh.types.BMesh,
    p0: tuple[float, float, float],
    p1: tuple[float, float, float],
    w: float,
    d: float,
    mat_idx: int = 0,
):
    """Connect two glTF 3D points with a rectangular steel strut/rafter."""
    bp0 = Vector((p0[0], -p0[2], p0[1]))
    bp1 = Vector((p1[0], -p1[2], p1[1]))
    diff = bp1 - bp0
    length = diff.length
    if length < 1e-5:
        return []
    mid = (bp0 + bp1) * 0.5
    rot = diff.normalized().to_track_quat("Z", "Y").to_euler("XYZ")
    return add_box_bm(bm, size=(w, d, length), loc=mid, rot=rot, mat_idx=mat_idx)


def _gltf_recess(x0: float, x1: float, y0: float, y1: float, z0: float, z1: float, fac: float):
    """Convert a glTF (X, Y-up, Z) recess AO box to Blender (X, Y, Z-up) recess_zones format."""
    return (x0, x1, -z1, -z0, y0, y1, fac)


# ------------------------------------------------------------------------------
# E1. BUILDING HOUSE ENTERABLE (~10.6m W(X) x 7.6m H(Y) x 9.6m D(Z), 800-1,400 tris)
#     Two-story ruined suburban/residential townhouse:
#     - Flush ground floor & porch (y=0..0.10m)
#     - Wide front porch doorway on +Z (x in [-1.40, +1.40], 2.80m W x 2.80m H)
#     - Rear backyard exit on -Z (x in [-1.30, +1.30], 2.60m W x 2.75m H)
#     - Interior kitchen counter/half-wall low cover (y=0.10..1.10m)
#     - Solid ground ceiling slab at y=3.35..3.72m (blocksOverhead shelter!)
#     - Storm-damaged pitched corrugated gable roof + exterior brick chimney
# ------------------------------------------------------------------------------
def build_building_house_enterable():
    clear_scene(arch=True)
    recess = [
        _gltf_recess(-4.45, 4.45, 0.0, 3.45, -4.25, 2.85, 0.74),
        _gltf_recess(-4.80, 4.80, 0.0, 3.30, 3.15, 4.80, 0.84),
    ]

    # --- 1. Structural Concrete: foundation, flush floor/porch, ceiling slab, columns, counter, trim ---
    bm_c = bmesh.new()
    # Flush ground floor slab & front porch deck (threshold = 0.10m <= 0.15m!)
    _gltf_box(bm_c, -4.80, 4.80, 0.00, 0.10, -4.60, 4.80)
    # Flush rear backyard stoop threshold
    _gltf_box(bm_c, -1.65, 1.65, 0.00, 0.08, -4.80, -4.60)
    # Foundation plinth skirt on exterior walls (y=0.10..0.48, side skirts butt cleanly between front/rear!)
    _gltf_box(bm_c, -4.86, -1.40, 0.10, 0.48, 2.74, 3.26)
    _gltf_box(bm_c, 1.40, 4.86, 0.10, 0.48, 2.74, 3.26)
    _gltf_box(bm_c, -4.86, -1.30, 0.10, 0.48, -4.66, -4.14)
    _gltf_box(bm_c, 1.30, 4.86, 0.10, 0.48, -4.66, -4.14)
    _gltf_box(bm_c, -4.86, -4.34, 0.10, 0.48, -4.14, 2.74)
    _gltf_box(bm_c, 4.34, 4.86, 0.10, 0.48, -4.14, 2.74)

    # Solid Ground Ceiling / 2nd-Floor Slab at y = 3.35..3.72m (airtight TriPod overhead shelter!)
    _gltf_box(bm_c, -4.96, 4.96, 3.35, 3.72, -4.74, 3.34)
    # 4 Front Porch Support Posts (x = +/-4.55, +/-1.65 -> 3.02m clear front porch opening!)
    for px in (-4.55, -1.65, 1.65, 4.55):
        _gltf_box(bm_c, px - 0.15, px + 0.15, 0.10, 3.12, 4.47, 4.77)
    # Front porch header beam (sits cleanly atop porch posts at y=3.12..3.38)
    _gltf_box(bm_c, -4.84, 4.84, 3.12, 3.38, 4.46, 4.78)

    # Interior Dividing Half-Wall / Kitchen Counter (low cover height = 1.10m!)
    _gltf_box(bm_c, 0.60, 4.35, 0.10, 1.02, -1.38, -0.78)
    _gltf_box(bm_c, 0.56, 4.35, 1.02, 1.10, -1.44, -0.72)  # countertop lip
    _gltf_box(bm_c, 0.60, 1.25, 0.10, 1.10, -2.45, -1.44)  # L-return breakfast bar

    # Doorway stone lintels & ground-floor window sills/lintels
    _gltf_box(bm_c, -1.55, 1.55, 2.90, 3.10, 2.70, 3.28)
    _gltf_box(bm_c, -1.45, 1.45, 2.85, 3.05, -4.68, -4.10)
    for wx in (-3.05, 3.05):
        _gltf_box(bm_c, wx - 0.96, wx + 0.96, 0.92, 1.04, 3.14, 3.34)
        _gltf_box(bm_c, wx - 0.96, wx + 0.96, 2.54, 2.68, 3.14, 3.30)
    # 2nd-story window sills & lintels (front +Z and rear -Z)
    for wx in (-2.85, 0.0, 2.85):
        _gltf_box(bm_c, wx - 0.82, wx + 0.82, 4.12, 4.24, 3.16, 3.34)
        _gltf_box(bm_c, wx - 0.82, wx + 0.82, 5.36, 5.48, 3.16, 3.30)
        _gltf_box(bm_c, wx - 0.82, wx + 0.82, 4.12, 4.24, -4.74, -4.56)
        _gltf_box(bm_c, wx - 0.82, wx + 0.82, 5.36, 5.48, -4.74, -4.56)
    # Chimney coping cap (y=7.36..7.48) topped by twin flue pots reaching exact H_y = 7.60m
    _gltf_box(bm_c, 4.62, 5.30, 7.34, 7.48, -1.78, -0.32)

    new_mesh_obj("House_Concrete", bm_c, "pbr_concrete", smooth=False, uv_scale=0.28, recess_zones=recess)

    # --- 2. Brick Ruin Walls (ground walls with wide openings + 2nd floor piers + chimney + gables) ---
    bm_b = bmesh.new()
    # Ground Front Wall (+Z: z in [+2.75, +3.20]) — Open Doorway x in [-1.40, +1.40], y in [0.10, 2.90]
    _gltf_box(bm_b, -4.80, -3.95, 0.48, 3.35, 2.75, 3.20)
    _gltf_box(bm_b, -3.95, -2.15, 0.48, 0.98, 2.75, 3.20)  # left window sill wall
    _gltf_box(bm_b, -3.95, -2.15, 2.56, 3.35, 2.75, 3.20)  # left window header
    _gltf_box(bm_b, -2.15, -1.40, 0.48, 3.35, 2.75, 3.20)
    _gltf_box(bm_b, -1.40, 1.40, 3.10, 3.35, 2.75, 3.20)   # front doorway brick header above concrete lintel
    _gltf_box(bm_b, 1.40, 2.15, 0.48, 3.35, 2.75, 3.20)
    _gltf_box(bm_b, 2.15, 3.95, 0.48, 0.98, 2.75, 3.20)    # right window sill wall
    _gltf_box(bm_b, 2.15, 3.95, 2.56, 3.35, 2.75, 3.20)    # right window header
    _gltf_box(bm_b, 3.95, 4.80, 0.48, 3.35, 2.75, 3.20)

    # Ground Rear Wall (-Z: z in [-4.60, -4.15]) — Open Backyard Exit x in [-1.30, +1.30], y in [0.10, 2.85]
    _gltf_box(bm_b, -4.80, -1.30, 0.48, 3.35, -4.60, -4.15)
    _gltf_box(bm_b, 1.30, 4.80, 0.48, 3.35, -4.60, -4.15)
    _gltf_box(bm_b, -1.30, 1.30, 3.05, 3.35, -4.60, -4.15)

    # Ground Side Walls (-X & +X solid, strictly between front & rear walls z in [-4.15, +2.75]!)
    _gltf_box(bm_b, -4.80, -4.35, 0.48, 3.35, -4.15, 2.75)
    _gltf_box(bm_b, 4.35, 4.80, 0.48, 3.35, -4.15, 2.75)

    # Exterior Stepped Brick Chimney on +X wall (proud at x in [+4.80, +5.26], y up to 7.34m)
    _gltf_box(bm_b, 4.80, 5.26, 0.10, 4.95, -1.72, -0.38)
    _gltf_box(bm_b, 4.80, 5.20, 4.95, 7.34, -1.62, -0.48)

    # Upper 2nd Story Brick Walls (y in [3.72, 5.60]) with 3 recessed front/rear window bays
    for z0, z1 in ((2.75, 3.20), (-4.60, -4.15)):
        _gltf_box(bm_b, -4.80, 4.80, 3.72, 4.20, z0, z1)   # lower spandrel
        _gltf_box(bm_b, -4.80, 4.80, 5.38, 5.60, z0, z1)   # upper spandrel
        for x0, x1 in ((-4.80, -3.60), (-2.10, -0.75), (0.75, 2.10), (3.60, 4.80)):
            _gltf_box(bm_b, x0, x1, 4.20, 5.38, z0, z1)
    # Upper Side Walls (-X & +X, strictly between front/rear z in [-4.15, +2.75] — zero corner z-fighting!)
    for x0, x1 in ((-4.80, -4.35), (4.35, 4.80)):
        _gltf_box(bm_b, x0, x1, 3.72, 4.20, -4.15, 2.75)
        _gltf_box(bm_b, x0, x1, 5.38, 5.60, -4.15, 2.75)
        for z0, z1 in ((-4.15, -3.20), (-1.65, 0.15), (1.70, 2.75)):
            _gltf_box(bm_b, x0, x1, 4.20, 5.38, z0, z1)

    # Triangular Brick Gable End Walls on -X and +X (Blender Y = -glTF Z: -3.20 to +4.60, ridge at Y=+0.70)
    gable_prof = [(-3.20, 5.60), (4.60, 5.60), (0.70, 7.22)]
    add_prism_bm(bm_b, gable_prof, 0.44, axis="X", loc=(-4.58, 0.0, 0.0))
    add_prism_bm(bm_b, gable_prof, 0.44, axis="X", loc=(4.58, 0.0, 0.0))

    new_mesh_obj("House_Brick", bm_b, "pbr_brick_ruin", smooth=False, uv_scale=0.30, recess_zones=recess)

    # --- 3. Recessed Upper Window Facade Core (opaque dark broken/boarded window panes) ---
    bm_w = bmesh.new()
    _gltf_box(bm_w, -4.28, 4.28, 3.82, 5.56, -4.08, 2.68)
    new_mesh_obj("House_Windows", bm_w, "pbr_window_facade", smooth=False, ground_ao=False, uv_scale=0.32, tint=(0.86, 0.89, 0.92))

    # --- 4. Pitched Storm-Damaged Corrugated Gable Roof + Front Porch Awning ---
    bm_cor = bmesh.new()
    # Ridge along X at glTF Z=-0.70 (Blender Y=+0.70), Y=7.28; eaves at Z=-4.80 and Z=+3.40, Y=5.55
    half_span = 4.10
    rise = 1.73
    slope_len = math.hypot(half_span, rise)
    slope_ang = math.atan2(rise, half_span)
    mid_y = (5.55 + 7.28) * 0.5

    # Rear (-Z, Blender +Y) slope: intact 2-panel corrugated sheets spanning x in [-5.25, +5.25] (non-overlapping!)
    add_box_bm(bm_cor, size=(5.40, slope_len, 0.14), loc=(-2.55, 2.75, mid_y), rot=(-slope_ang, 0.0, 0.0))
    add_box_bm(bm_cor, size=(5.10, slope_len, 0.14), loc=(2.70, 2.75, mid_y + 0.03), rot=(-slope_ang + 0.02, 0.0, 0.0))

    # Front (+Z, Blender -Y) slope: intact right/center (x in [-1.65, +5.25]), storm-torn hole on upper-left!
    add_box_bm(bm_cor, size=(6.90, slope_len, 0.14), loc=(1.80, -1.35, mid_y), rot=(slope_ang, 0.0, 0.0))
    # Lower-left surviving front roof panel (x in [-4.40, -1.65], cleanly abutting -X rake strip!)
    add_box_bm(bm_cor, size=(2.75, slope_len * 0.50, 0.14), loc=(-3.025, -2.35, 5.98), rot=(slope_ang, 0.0, 0.0))
    # Narrow surviving edge strip along -X rake (x in [-5.25, -4.40])
    add_box_bm(bm_cor, size=(0.85, slope_len, 0.14), loc=(-4.825, -1.35, mid_y), rot=(slope_ang, 0.0, 0.0))

    # Front Porch Lean-To Corrugated Roof (glTF Z = +3.18..+4.80, Y = 3.68 -> 3.24)
    p_len = math.hypot(1.64, 0.44)
    p_ang = math.atan2(0.44, 1.64)
    add_box_bm(bm_cor, size=(10.10, p_len, 0.12), loc=(0.0, -3.98, 3.46), rot=(p_ang, 0.0, 0.0))

    new_mesh_obj("House_Corrugated", bm_cor, "pbr_corrugated", smooth=False, uv_scale=0.30, recess_zones=recess)

    # --- 5. Rusted Metal: Porch Railings, Boarded Shutters, Exposed Rafters, Gutters & Flue Pots ---
    bm_m = bmesh.new()
    # Flanking Front Porch Railings ONLY (leaves x in [-1.65, +1.65] 100% open for entry!)
    for x0, x1 in ((-4.40, -1.80), (1.80, 4.40)):
        _gltf_box(bm_m, x0, x1, 0.92, 0.98, 4.58, 4.66)
        _gltf_box(bm_m, x0, x1, 0.48, 0.53, 4.59, 4.65)
        bx = (x0 + x1) * 0.5
        _gltf_box(bm_m, bx - 0.03, bx + 0.03, 0.10, 0.92, 4.59, 4.65)
    # Side porch rails at x = +/-4.55
    for sx in (-4.55, 4.55):
        _gltf_box(bm_m, sx - 0.04, sx + 0.04, 0.92, 0.98, 3.26, 4.47)
        _gltf_box(bm_m, sx - 0.03, sx + 0.03, 0.48, 0.53, 3.26, 4.47)

    # Ground front window details: shattered mullions on left (-3.05), angled barricade boards on right (+3.05)
    for mx in (-3.50, -2.60):
        _gltf_box(bm_m, mx - 0.03, mx + 0.03, 1.00, 2.56, 2.94, 3.00)
    _gltf_box(bm_m, 2.08, 4.02, 1.32, 1.54, 3.20, 3.28, rot=(0.0, 0.08, 0.0))
    _gltf_box(bm_m, 2.08, 4.02, 1.88, 2.10, 3.20, 3.28, rot=(0.0, -0.06, 0.0))
    # Boarded upper window planks on 2 upper front windows
    _gltf_box(bm_m, -3.65, -2.05, 4.52, 4.74, 3.20, 3.28, rot=(0.0, -0.09, 0.0))
    _gltf_box(bm_m, 2.05, 3.65, 4.82, 5.04, 3.20, 3.28, rot=(0.0, 0.07, 0.0))

    # Exposed Steel/Timber Roof Rafters & Ridge Beam visible through storm-torn roof hole!
    _gltf_box(bm_m, -5.20, 5.20, 7.18, 7.36, -0.82, -0.58)  # ridge beam cap
    for rx in (-4.10, -3.30, -2.50, -1.75):
        _gltf_strut(bm_m, (rx, 7.22, -0.70), (rx, 5.60, 3.28), 0.11, 0.15)
    # Purlins across the torn roof hole (inset 2cm from corrugated edges)
    _gltf_box(bm_m, -4.38, -1.67, 6.62, 6.72, 0.50, 0.62)
    _gltf_box(bm_m, -4.38, -1.67, 6.14, 6.24, 1.72, 1.84)

    # Front eaves gutter + downspout on -X/+Z corner + twin chimney flue pots (reaching 7.60m!)
    _gltf_box(bm_m, -5.05, 5.05, 3.16, 3.28, 4.76, 4.84)
    _gltf_cyl(bm_m, 0.055, 0.055, 3.10, -4.74, 1.65, 4.72, segs=6)
    _gltf_cyl(bm_m, 0.09, 0.08, 0.16, 4.96, 7.52, -1.32, segs=6)
    _gltf_cyl(bm_m, 0.09, 0.08, 0.16, 4.96, 7.52, -0.78, segs=6)

    new_mesh_obj("House_Metal", bm_m, "pbr_rusted_metal", smooth=False, uv_scale=0.34, recess_zones=recess)
    export_glb("building_house_enterable.glb")


# ------------------------------------------------------------------------------
# E2. BUILDING CLINIC ENTERABLE (~13.8m W(X) x 8.6m H(Y) x 11.2m D(Z), 1,000-1,600 tris)
#     Ruined neighborhood medical clinic / pharmacy:
#     - Shattered double-glass lobby entrance on +Z (x in [-1.90, +1.90], 3.80m W x 3.14m H)
#     - Side ambulance bay doorway on -X (z in [-1.40, +1.40], 2.80m W x 3.14m H)
#     - Interior reception desk (1.12m low cover) + 2 rear exam bay partitions (>=2.7m clearances)
#     - Solid ground ceiling slab at y=3.55..4.02m (blocksOverhead shelter!)
#     - Glowing pbr_emissive_emerald clinic cross sign above entrance + rooftop AC chillers
# ------------------------------------------------------------------------------
def build_building_clinic_enterable():
    clear_scene(arch=True)
    recess = [_gltf_recess(-5.95, 5.95, 0.0, 3.60, -4.55, 4.55, 0.74)]

    # --- 1. Modernist Civic Concrete Shell, Slabs, Canopies, Reception & Exam Partitions ---
    bm_c = bmesh.new()
    # Flush ground floor slab & entry aprons (non-overlapping at Z=+5.00 and X=-6.40!)
    _gltf_box(bm_c, -6.40, 6.40, 0.00, 0.08, -5.00, 5.00)
    _gltf_box(bm_c, -2.50, 2.50, 0.00, 0.06, 5.00, 5.80)
    _gltf_box(bm_c, -6.90, -6.40, 0.00, 0.06, -1.80, 1.80)

    # Solid Ground Ceiling Slab at y = 3.55..4.02m (solid overhead TriPod shelter!)
    _gltf_box(bm_c, -6.62, 6.62, 3.55, 4.02, -5.18, 5.18)

    # Front Ground Wall (+Z: z in [+4.50, +5.00]) — 3.80m Lobby Entrance x in [-1.90, +1.90]
    # Piers stop cleanly at y=3.22 under continuous header lintel y=3.22..3.55 (zero coplanar overlap!)
    _gltf_box(bm_c, -6.40, -5.60, 0.08, 3.22, 4.50, 5.00)  # corner pier L
    _gltf_box(bm_c, 5.60, 6.40, 0.08, 3.22, 4.50, 5.00)    # corner pier R
    _gltf_box(bm_c, -2.50, -1.90, 0.08, 3.22, 4.50, 5.00)  # lobby jamb L
    _gltf_box(bm_c, 1.90, 2.50, 0.08, 3.22, 4.50, 5.00)    # lobby jamb R
    _gltf_box(bm_c, -5.60, -2.50, 0.08, 1.02, 4.50, 5.00)  # shattered lobby display kick-wall L
    _gltf_box(bm_c, 2.50, 5.60, 0.08, 1.02, 4.50, 5.00)    # shattered lobby display kick-wall R
    _gltf_box(bm_c, -6.40, 6.40, 3.22, 3.55, 4.50, 5.00)   # front header lintel

    # Left Ground Wall (-X: x in [-6.40, -5.90], z in [-4.50, +4.50] strictly between front/rear!)
    _gltf_box(bm_c, -6.40, -5.90, 0.08, 3.55, -4.50, -1.40)
    _gltf_box(bm_c, -6.40, -5.90, 0.08, 3.55, 1.40, 4.50)
    _gltf_box(bm_c, -6.40, -5.90, 3.22, 3.55, -1.40, 1.40)  # ambulance bay lintel (2.80m W x 3.14m H!)

    # Rear Ground Wall (-Z: z in [-5.00, -4.50]) solid full width
    _gltf_box(bm_c, -6.40, 6.40, 0.08, 3.55, -5.00, -4.50)

    # Right Ground Wall (+X: x in [+5.90, +6.40], z in [-4.50, +4.50] strictly between front/rear!)
    _gltf_box(bm_c, 5.90, 6.40, 0.08, 2.05, -4.50, 4.50)
    _gltf_box(bm_c, 5.90, 6.40, 3.12, 3.55, -4.50, 4.50)
    for z0, z1 in ((-4.50, -3.50), (-0.65, 0.65), (3.50, 4.50)):
        _gltf_box(bm_c, 5.90, 6.40, 2.05, 3.12, z0, z1)

    # Interior Reception Desk (1.12m low cover, >= 2.70m walkable clearances on all sides!)
    _gltf_box(bm_c, -1.60, 1.60, 0.08, 1.04, 0.22, 0.88)
    _gltf_box(bm_c, -1.65, 1.65, 1.04, 1.12, 0.18, 0.92)   # desk lip
    _gltf_box(bm_c, 0.95, 1.60, 0.08, 1.12, -0.40, 0.18)   # right L-return wing

    # 2 Interior Exam Bay Partitions / Pillars (clearances >= 2.70m to walls & reception desk!)
    _gltf_box(bm_c, -3.20, -2.50, 0.08, 3.55, -4.50, -3.10)
    _gltf_box(bm_c, 2.50, 3.20, 0.08, 3.55, -4.50, -3.10)

    # Cantilevered +Z Lobby Canopy & -X Ambulance Bay Overhang (butt cleanly to ceiling slab!)
    _gltf_box(bm_c, -3.70, 3.70, 3.42, 3.84, 5.18, 6.00)
    _gltf_box(bm_c, -6.90, -6.62, 3.42, 3.84, -2.40, 2.40)

    # 2nd Floor Clinical Wing (y = 4.02..7.18m): horizontal ribbon spandrels (non-overlapping corners!)
    for z0, z1 in ((4.50, 5.00), (-5.00, -4.50)):
        _gltf_box(bm_c, -6.40, 6.40, 4.02, 4.86, z0, z1)
        _gltf_box(bm_c, -6.40, 6.40, 6.46, 7.18, z0, z1)
    for x0, x1 in ((-6.40, -5.90), (5.90, 6.40)):
        _gltf_box(bm_c, x0, x1, 4.02, 4.86, -4.50, 4.50)
        _gltf_box(bm_c, x0, x1, 6.46, 7.18, -4.50, 4.50)
    # Corner piers & modernist vertical sun-shade pilasters (y=4.86..6.46 strictly between spandrels!)
    for px in (-6.18, -3.85, -1.65, 1.65, 3.85, 6.18):
        w = 0.56 if abs(px) > 5.5 else 0.36
        _gltf_box(bm_c, px - w * 0.5, px + w * 0.5, 4.86, 6.46, 4.52, 5.14)
        _gltf_box(bm_c, px - w * 0.5, px + w * 0.5, 4.86, 6.46, -5.12, -4.52)
    for pz in (-2.40, 0.0, 2.40):
        _gltf_box(bm_c, -6.54, -5.92, 4.86, 6.46, pz - 0.18, pz + 0.18)
        _gltf_box(bm_c, 5.92, 6.54, 4.86, 6.46, pz - 0.18, pz + 0.18)

    # Roof Slab + Architectural +X Cornice Fin (spans exact X in [-6.90, +6.90] = 13.80m!)
    _gltf_box(bm_c, -6.68, 6.90, 7.18, 7.56, -5.20, 5.22)
    # Rooftop Parapet Walls (non-overlapping corners + blasted -X/+Z corner + elevated clinic bulkhead!)
    _gltf_box(bm_c, -2.50, 2.50, 7.56, 8.42, 4.66, 5.08)   # elevated central clinic sign parapet
    _gltf_box(bm_c, 2.50, 6.45, 7.56, 7.98, 4.66, 5.05)
    _gltf_box(bm_c, -6.45, 6.45, 7.56, 7.98, -5.05, -4.66)
    _gltf_box(bm_c, -6.45, -6.04, 7.56, 7.98, -4.66, 1.90)  # stops short at blasted -X/+Z corner!
    _gltf_box(bm_c, 6.04, 6.45, 7.56, 7.98, -4.66, 4.66)

    new_mesh_obj("Clinic_Concrete", bm_c, "pbr_concrete", smooth=False, uv_scale=0.28, recess_zones=recess)

    # --- 2. Recessed Clinic Window Facade (2nd floor ribbon windows + +X high clinic strip) ---
    bm_w = bmesh.new()
    _gltf_box(bm_w, -5.92, 5.92, 4.88, 6.44, -4.52, 4.52)
    _gltf_box(bm_w, 5.98, 6.16, 2.07, 3.10, -3.50, 3.50)
    new_mesh_obj("Clinic_Windows", bm_w, "pbr_window_facade", smooth=False, ground_ao=False, uv_scale=0.30, tint=(0.82, 0.88, 0.92))

    # --- 3. Dark Alloy: Clinic Cross Lightbox, Corner Blade Sign, Reception Terminal & HVAC Grilles ---
    bm_d = bmesh.new()
    # Main medical cross lightbox backing above +Z entrance (tilted gently for weathered look)
    _gltf_box(bm_d, -1.18, 1.18, 6.18, 8.30, 5.10, 5.30, rot=(0.0, 0.035, 0.0))
    # Corner projecting vertical pharmacy blade sign housing on -X/+Z
    _gltf_box(bm_d, -6.88, -6.46, 4.52, 6.72, 4.55, 4.82)
    # Reception desk terminal monitor silhouette (within desk footprint)
    _gltf_box(bm_d, -0.55, 0.15, 1.12, 1.48, 0.42, 0.56)
    # Rooftop AC louver caps
    _gltf_box(bm_d, -3.20, -1.20, 8.42, 8.54, -2.50, -0.70)
    _gltf_box(bm_d, 1.30, 3.10, 8.30, 8.40, -1.90, -0.30)
    new_mesh_obj("Clinic_DarkAlloy", bm_d, "pbr_dark_alloy", smooth=False, uv_scale=0.35)

    # --- 4. Rusted Metal: Shattered Lobby Mullions, Ambulance Hood/Bollards, Rooftop AC & Rebar ---
    bm_m = bmesh.new()
    # Shattered front lobby glass mullions & transom bar
    for mx in (-4.60, -3.50, 3.50, 4.60):
        _gltf_box(bm_m, mx - 0.04, mx + 0.04, 1.02, 3.22, 4.72, 4.80)
    _gltf_box(bm_m, -1.90, 1.90, 3.14, 3.22, 4.70, 4.82)
    # Ambulance bay roll-up shutter hood & protective crash bollards (clear of 2.8m x 3.14m opening!)
    _gltf_cyl(bm_m, 0.22, 0.22, 3.10, -6.54, 3.46, 0.0, segs=8, rot=(math.pi * 0.5, 0.0, 0.0))
    for bz in (-1.78, 1.78):
        _gltf_cyl(bm_m, 0.11, 0.11, 0.90, -6.72, 0.45, bz, segs=8)
    # Rooftop HVAC AC Chiller Units & Ducting (peaking at exact H_y = 8.60m!)
    _gltf_box(bm_m, -3.35, -1.05, 7.56, 8.42, -2.65, -0.55)
    _gltf_box(bm_m, 1.15, 3.25, 7.56, 8.30, -2.05, -0.15)
    _gltf_cyl(bm_m, 0.34, 0.34, 0.36, -2.20, 8.42, -1.60, segs=8)  # fan cowl reaches 8.60m!
    _gltf_box(bm_m, -1.05, 1.15, 7.64, 8.02, -1.70, -1.25)        # connecting HVAC duct
    _gltf_cyl(bm_m, 0.14, 0.14, 0.95, 3.95, 8.04, -3.10, segs=8)  # medical exhaust stack
    # Rebar cluster protruding from blasted -X/+Z parapet corner
    _add_rebar_cluster(
        bm_m,
        [(-6.22, -2.10, 7.80), (-5.50, -4.85, 7.75), (-3.80, -4.85, 7.78), (-2.65, -4.85, 7.90)],
        Vector((-0.45, -0.55, 0.22)),
        length=0.85,
        seed=62,
    )
    new_mesh_obj("Clinic_Metal", bm_m, "pbr_rusted_metal", smooth=False, uv_scale=0.34, recess_zones=recess)

    # --- 5. Emissive Emerald: Iconic Clinic Cross Sign + Corner Blade + Entrance Triage Strip ---
    bm_e = bmesh.new()
    # 3D Glowing Medical Cross on front lightbox (non-coplanar bars: vertical slightly prouder by 1.5cm!)
    _gltf_box(bm_e, -0.26, 0.26, 6.40, 8.08, 5.30, 5.41, rot=(0.0, 0.035, 0.0))
    _gltf_box(bm_e, -0.84, 0.84, 6.98, 7.50, 5.31, 5.395, rot=(0.0, 0.035, 0.0))
    # Corner blade sign emerald strip (front & rear faces, clear of alloy box!)
    _gltf_box(bm_e, -6.82, -6.52, 4.72, 6.52, 4.50, 4.87)
    # Entrance triage glow bar under +Z canopy
    _gltf_box(bm_e, -1.65, 1.65, 3.36, 3.42, 5.76, 5.88)
    new_mesh_obj("Clinic_Emissive", bm_e, "pbr_emissive_emerald", smooth=False, ground_ao=False, uv_scale=0.35)

    export_glb("building_clinic_enterable.glb")


# ------------------------------------------------------------------------------
# E3. BUILDING GAS STATION (~16.4m W(X) x 6.4m H(Y) x 13.4m D(Z), 900-1,500 tris)
#     Post-apocalyptic roadside gas station & convenience mart:
#     - Front half (+Z): cantilevered drive-under fuel canopy (y=4.60..5.65m),
#       broken amber neon fascia strip, 4 concrete/steel columns, 2 pump islands (1.35m low cover)
#     - Rear half (-Z): enterable convenience store kiosk (11.0m W x 5.5m D,
#       3.2m front opening facing +Z, interior checkout counter, solid roof slab y=3.5m)
# ------------------------------------------------------------------------------
def build_building_gas_station():
    clear_scene(arch=True)
    recess = [
        _gltf_recess(-5.15, 5.15, 0.0, 3.55, -6.35, -1.55, 0.74),
        _gltf_recess(-8.00, 8.00, 0.0, 4.65, -0.20, 6.60, 0.86),
    ]

    # --- 1. Concrete: Kiosk Shell, Roof Slab, Checkout Counter, Apron, Island Curbs & Plinths ---
    bm_c = bmesh.new()
    # Kiosk floor slab + forecourt concrete apron (ultra-flush, non-overlapping at z=-1.20!)
    _gltf_box(bm_c, -5.50, 5.50, 0.00, 0.08, -6.70, -1.20)
    _gltf_box(bm_c, -8.00, 8.00, 0.00, 0.05, -1.20, 6.55)

    # Convenience Store Kiosk Walls (11.0m W: x in [-5.50, +5.50], 5.5m D: z in [-6.70, -1.20])
    # Front wall (+Z: z in [-1.60, -1.20]) — 3.20m Wide Entrance x in [-1.60, +1.60], y in [0.08, 3.05]
    # Piers stop cleanly at y=3.05 under continuous header lintel y=3.05..3.48 (zero coplanar overlap!)
    _gltf_box(bm_c, -5.50, -4.95, 0.08, 3.05, -1.60, -1.20)
    _gltf_box(bm_c, 4.95, 5.50, 0.08, 3.05, -1.60, -1.20)
    _gltf_box(bm_c, -2.05, -1.60, 0.08, 3.05, -1.60, -1.20)
    _gltf_box(bm_c, 1.60, 2.05, 0.08, 3.05, -1.60, -1.20)
    _gltf_box(bm_c, -4.95, -2.05, 0.08, 1.00, -1.60, -1.20)  # left kick-wall
    _gltf_box(bm_c, 2.05, 4.95, 0.08, 1.00, -1.60, -1.20)    # right kick-wall
    _gltf_box(bm_c, -5.50, 5.50, 3.05, 3.48, -1.60, -1.20)   # front header lintel
    # Solid Left (-X), Right (+X), and Rear (-Z) kiosk walls (non-overlapping corners!)
    _gltf_box(bm_c, -5.50, -5.10, 0.08, 3.48, -6.70, -1.60)
    _gltf_box(bm_c, 5.10, 5.50, 0.08, 3.48, -6.70, -1.60)
    _gltf_box(bm_c, -5.10, 5.10, 0.08, 3.48, -6.70, -6.30)

    # Solid Kiosk Roof Slab at y = 3.48..3.88m (blocksOverhead shelter!) + non-overlapping parapet
    _gltf_box(bm_c, -5.72, 5.72, 3.48, 3.88, -6.70, -1.02)
    _gltf_box(bm_c, -5.56, 5.56, 3.88, 4.30, -1.42, -1.16)
    _gltf_box(bm_c, -5.56, 2.80, 3.88, 4.26, -6.66, -6.40)
    _gltf_box(bm_c, -5.56, -5.30, 3.88, 4.26, -6.40, -1.42)
    _gltf_box(bm_c, 5.30, 5.56, 3.88, 4.26, -4.90, -1.42)

    # Interior Kiosk Checkout Counter (1.12m low cover) + Right Merch Shelf (1.20m low cover)
    _gltf_box(bm_c, -4.10, -1.20, 0.08, 1.04, -4.48, -3.78)
    _gltf_box(bm_c, -4.15, -1.15, 1.04, 1.12, -4.52, -3.74)
    _gltf_box(bm_c, 2.40, 4.70, 0.08, 1.20, -4.48, -3.86)

    # 2 Fuel Pump Island Raised Curbs (x = +/-3.80, z in [+1.20, +5.20]) + 4 Column Crash Plinths
    for ix in (-3.80, 3.80):
        _gltf_box(bm_c, ix - 0.65, ix + 0.65, 0.05, 0.22, 1.20, 5.20)
        for cz in (1.65, 4.75):
            _gltf_box(bm_c, ix - 0.36, ix + 0.36, 0.22, 0.90, cz - 0.36, cz + 0.36)

    new_mesh_obj("Gas_Concrete", bm_c, "pbr_concrete", smooth=False, uv_scale=0.28, recess_zones=recess)

    # --- 2. Corrugated Fuel Canopy Roof Deck + Kiosk Awning ---
    bm_cor = bmesh.new()
    # Main drive-under canopy corrugated ceiling & roof deck (y = 4.66..5.54, x = +/-7.92, z = -0.02..+6.42)
    _gltf_box(bm_cor, -7.92, 7.92, 4.66, 5.54, -0.02, 6.42)
    # Storm-loosened hanging corrugated corner sheet on +X/+Z roof edge (safely at y >= 4.54m!)
    _gltf_box(bm_cor, 6.20, 7.90, 4.64, 4.74, 5.10, 6.40, rot=(0.08, 0.04, 0.0))
    # Kiosk front rain canopy
    _gltf_box(bm_cor, -5.50, 5.50, 3.24, 3.40, -1.20, -0.45, rot=(0.10, 0.0, 0.0))
    new_mesh_obj("Gas_Corrugated", bm_cor, "pbr_corrugated", smooth=False, uv_scale=0.28, recess_zones=recess)

    # --- 3. Rusted Metal: 4 Canopy Columns, Perimeter Fascia, Underside Girders, Sign Crest & Kiosk HVAC ---
    bm_m = bmesh.new()
    # 4 Steel Canopy Support Columns + Capitals (stop cleanly at y=4.54 beneath underside girders!)
    for ix in (-3.80, 3.80):
        for cz in (1.65, 4.75):
            _gltf_box(bm_m, ix - 0.23, ix + 0.23, 0.90, 4.38, cz - 0.23, cz + 0.23)
            _gltf_box(bm_m, ix - 0.42, ix + 0.42, 4.38, 4.54, cz - 0.42, cz + 0.42)
        # Protective crash pipe bollards at front & back ends of each pump island
        for bz in (1.28, 5.12):
            _gltf_box(bm_m, ix - 0.48, ix + 0.48, 0.94, 1.04, bz - 0.05, bz + 0.05)
            for ox in (-0.44, 0.44):
                _gltf_box(bm_m, ix + ox - 0.05, ix + ox + 0.05, 0.22, 0.94, bz - 0.05, bz + 0.05)

    # Canopy Perimeter Fascia Frame (exact 16.40m W: [-8.20..+8.20], 7.00m D: [-0.30..+6.70], y=4.60..5.65)
    _gltf_box(bm_m, -8.16, 8.16, 4.60, 5.65, 6.42, 6.66)    # front fascia
    _gltf_box(bm_m, -8.16, 8.16, 4.60, 5.65, -0.26, -0.02)  # rear fascia
    _gltf_box(bm_m, -8.16, -7.92, 4.60, 5.65, -0.02, 6.42)  # left fascia
    _gltf_box(bm_m, 7.92, 8.16, 4.60, 5.65, -0.02, 6.42)    # right fascia
    # Exposed underside structural I-beam girders spanning across the 4 columns (y=4.54..4.66)
    for gz in (1.65, 4.75):
        _gltf_box(bm_m, -7.92, 7.92, 4.54, 4.66, gz - 0.16, gz + 0.16)
    for gx in (-3.80, 3.80):
        _gltf_box(bm_m, gx - 0.16, gx + 0.16, 4.54, 4.66, -0.02, 1.49)
        _gltf_box(bm_m, gx - 0.16, gx + 0.16, 4.54, 4.66, 1.81, 4.59)
        _gltf_box(bm_m, gx - 0.16, gx + 0.16, 4.54, 4.66, 4.91, 6.42)

    # Tall Weathered Roadside Brand Sign Crest on front-left canopy (peaks at exact H_y = 6.40m!)
    _gltf_box(bm_m, -7.60, -3.20, 5.65, 6.36, 6.38, 6.64, rot=(0.0, 0.018, 0.0))

    # Kiosk storefront window mullions & rooftop AC unit
    for mx in (-3.95, -2.95, 2.95, 3.95):
        _gltf_box(bm_m, mx - 0.04, mx + 0.04, 1.00, 3.05, -1.42, -1.34)
    _gltf_box(bm_m, -2.60, -0.70, 3.88, 4.86, -5.30, -3.70)
    _gltf_cyl(bm_m, 0.28, 0.28, 0.30, -1.65, 5.01, -4.50, segs=8)

    new_mesh_obj("Gas_Metal", bm_m, "pbr_rusted_metal", smooth=False, uv_scale=0.32, recess_zones=recess)

    # --- 4. Dark Alloy: 4 Weathered Fuel Dispensers (1.35m low cover!) + Exterior Ice Chest ---
    bm_d = bmesh.new()
    for ix in (-3.80, 3.80):
        for pz in (2.60, 3.80):
            # Main pump chassis (y = 0.22..1.24) + top meter cap collar (1.24..1.35 = exact 1.35m low cover!)
            _gltf_box(bm_d, ix - 0.42, ix + 0.42, 0.22, 1.24, pz - 0.34, pz + 0.34)
            _gltf_box(bm_d, ix - 0.45, ix + 0.45, 1.24, 1.35, pz - 0.37, pz + 0.37)
            # Side fuel hose nozzle cradle
            _gltf_box(bm_d, ix + 0.42, ix + 0.50, 0.62, 1.12, pz - 0.12, pz + 0.12)
    # Exterior ice-chest / vending cover box against kiosk +X wall (x in [+5.50, +6.22])
    _gltf_box(bm_d, 5.50, 6.22, 0.05, 1.12, -3.50, -1.65)
    # Kiosk cash register on checkout counter
    _gltf_box(bm_d, -2.50, -1.95, 1.12, 1.40, -4.25, -3.88)
    new_mesh_obj("Gas_DarkAlloy", bm_d, "pbr_dark_alloy", smooth=False, uv_scale=0.34)

    # --- 5. Window Facade: Partial Surviving Kiosk Corner Glass + Pump Meter Glass ---
    bm_w = bmesh.new()
    _gltf_box(bm_w, -4.95, -4.00, 1.00, 3.05, -1.44, -1.36)
    _gltf_box(bm_w, 4.00, 4.95, 1.00, 3.05, -1.44, -1.36)
    new_mesh_obj("Gas_Windows", bm_w, "pbr_window_facade", smooth=False, ground_ao=False, uv_scale=0.32, tint=(0.82, 0.86, 0.90))

    # --- 6. Emissive Amber: Broken Neon Fascia Strip, Pump Price Displays & Kiosk Entrance Sign ---
    bm_e = bmesh.new()
    # Front (+Z) broken neon segments (exact outer Z=+6.70, X=+/-8.20, proud of fascia at 6.66!)
    _gltf_box(bm_e, -8.12, -3.15, 5.04, 5.20, 6.66, 6.70)
    _gltf_box(bm_e, -1.35, 2.75, 5.00, 5.16, 6.66, 6.70, rot=(0.0, -0.045, 0.0))
    _gltf_box(bm_e, 4.65, 8.12, 5.04, 5.20, 6.66, 6.70)
    # Left (-X), Right (+X), Rear (-Z) surviving broken neon strips (proud of fascia!)
    _gltf_box(bm_e, -8.20, -8.16, 5.04, 5.20, -0.02, 3.10)
    _gltf_box(bm_e, -8.20, -8.16, 5.04, 5.20, 4.25, 6.42)
    _gltf_box(bm_e, 8.16, 8.20, 5.04, 5.20, 1.30, 6.42)
    _gltf_box(bm_e, -6.50, 1.40, 5.04, 5.20, -0.30, -0.26)
    # Flickering amber price displays on front pump of each island
    _gltf_box(bm_e, -4.22, -3.38, 0.92, 1.14, 4.14, 4.18)
    _gltf_box(bm_e, 3.38, 4.22, 0.92, 1.14, 4.14, 4.18)
    # Kiosk convenience mart glowing header strip over the 3.2m front door
    _gltf_box(bm_e, -1.55, 1.55, 3.38, 3.52, -0.52, -0.44)
    new_mesh_obj("Gas_Emissive", bm_e, "pbr_emissive_amber", smooth=False, ground_ao=False, uv_scale=0.35)

    export_glb("building_gas_station.glb")


# ------------------------------------------------------------------------------
# E4. BUILDING GARAGE ENTERABLE (~11.6m W(X) x 5.6m H(Y) x 9.4m D(Z), 700-1,200 tris)
#     Neighborhood auto-repair / industrial workshop:
#     - Twin wide open service bays on +Z (3.60m wide each: [-4.20..-0.60] & [+0.60..+4.20])
#       separated by a 1.20m central concrete pillar ([-0.60..+0.60])
#     - Side exit door on +X (2.40m wide: z in [-1.20, +1.20], y in [0.08, 2.85])
#     - Interior workbench (-X wall) + freestanding steel rack cover (1.15m low cover)
#     - Solid pitched corrugated roof shelter at y=4.20..5.60m (blocksOverhead!)
# ------------------------------------------------------------------------------
def build_building_garage_enterable():
    clear_scene(arch=True)
    recess = [_gltf_recess(-5.10, 5.10, 0.0, 4.25, -4.00, 4.00, 0.76)]

    # --- 1. Concrete: Floor Slab, Twin-Bay Front Piers, Rear/Side Walls & Clerestory Pilasters ---
    bm_c = bmesh.new()
    # Flush workshop floor slab + twin front bay threshold aprons (non-overlapping at z=4.40!)
    _gltf_box(bm_c, -5.50, 5.50, 0.00, 0.08, -4.40, 4.40)
    _gltf_box(bm_c, -4.25, -0.55, 0.00, 0.05, 4.40, 4.70)
    _gltf_box(bm_c, 0.55, 4.25, 0.00, 0.05, 4.40, 4.70)

    # Front Wall (+Z: z in [+3.95, +4.40]) — Twin 3.60m Open Service Bays!
    # Piers stop cleanly at y=3.62 under continuous header lintel y=3.62..4.20 (zero overlap!)
    _gltf_box(bm_c, -5.50, -4.20, 0.08, 3.62, 3.95, 4.40)  # Left corner pier
    _gltf_box(bm_c, -0.60, 0.60, 0.08, 3.62, 3.95, 4.40)   # Central bay divider pillar
    _gltf_box(bm_c, 4.20, 5.50, 0.08, 3.62, 3.95, 4.40)    # Right corner pier
    _gltf_box(bm_c, -5.50, 5.50, 3.62, 4.20, 3.95, 4.40)   # Continuous front bay lintel

    # Right Wall (+X: x in [+5.05, +5.50], z in [-3.95, +3.95] strictly between front/rear!)
    _gltf_box(bm_c, 5.05, 5.50, 0.08, 4.20, -3.95, -1.20)
    _gltf_box(bm_c, 5.05, 5.50, 0.08, 4.20, 1.20, 3.95)
    _gltf_box(bm_c, 5.05, 5.50, 2.85, 4.20, -1.20, 1.20)   # 2.40m Side Exit Door lintel!

    # Left Wall (-X: x in [-5.50, -5.05], z in [-3.95, +3.95] strictly between front/rear!)
    _gltf_box(bm_c, -5.50, -5.05, 0.08, 2.35, -3.95, 3.95)
    _gltf_box(bm_c, -5.50, -5.05, 3.45, 4.20, -3.95, 3.95)
    for z0, z1 in ((-3.95, -3.55), (-0.45, 0.45), (3.55, 3.95)):
        _gltf_box(bm_c, -5.50, -5.05, 2.35, 3.45, z0, z1)

    # Rear Wall (-Z: z in [-4.40, -3.95]) — full width solid lower dado + 3 clerestory bays
    _gltf_box(bm_c, -5.50, 5.50, 0.08, 2.35, -4.40, -3.95)
    _gltf_box(bm_c, -5.50, 5.50, 3.45, 4.20, -4.40, -3.95)
    for x0, x1 in ((-5.50, -4.65), (-2.05, -1.35), (1.35, 2.05), (4.65, 5.50)):
        _gltf_box(bm_c, x0, x1, 2.35, 3.45, -4.40, -3.95)

    # Exterior protective corner concrete bumpers flanking bays
    for bx in (-4.42, -0.38, 0.38, 4.42):
        _gltf_box(bm_c, bx - 0.16, bx + 0.16, 0.05, 0.85, 4.40, 4.62)

    new_mesh_obj("Garage_Concrete", bm_c, "pbr_concrete", smooth=False, uv_scale=0.28, recess_zones=recess)

    # --- 2. Solid Pitched Corrugated Roof + Gable Ends + Side Door Canopy ---
    bm_cor = bmesh.new()
    eave_y, ridge_y = 4.20, 5.56
    half_d = 4.68
    slope_len = math.hypot(half_d, ridge_y - eave_y)
    slope_ang = math.atan2(ridge_y - eave_y, half_d)
    mid_y = (eave_y + ridge_y) * 0.5
    # Unbroken solid corrugated roof slopes spanning exact X in [-5.80, +5.80] (11.60m) & Z in [-4.70, +4.70] (9.40m)
    add_box_bm(bm_cor, size=(11.60, slope_len, 0.14), loc=(0.0, -half_d * 0.5, mid_y), rot=(slope_ang, 0.0, 0.0))
    add_box_bm(bm_cor, size=(11.60, slope_len, 0.14), loc=(0.0, half_d * 0.5, mid_y), rot=(-slope_ang, 0.0, 0.0))
    # Triangular gable infill walls at X = +/-5.38
    gable_prof = [(-4.40, eave_y), (4.40, eave_y), (0.0, ridge_y - 0.05)]
    add_prism_bm(bm_cor, gable_prof, 0.24, axis="X", loc=(-5.38, 0.0, 0.0))
    add_prism_bm(bm_cor, gable_prof, 0.24, axis="X", loc=(5.38, 0.0, 0.0))
    # +X side exit door rain hood sloping down toward +X (rot around Blender +Y > 0 dips +X downward!)
    _gltf_box(bm_cor, 5.44, 5.80, 2.98, 3.10, -1.50, 1.50, rot=(0.0, 0.16, 0.0))

    new_mesh_obj("Garage_Corrugated", bm_cor, "pbr_corrugated", smooth=False, uv_scale=0.30, recess_zones=recess)

    # --- 3. Rusted Metal: Rolled-Up Bay Shutters, Roof Portal Trusses, Workbench & Steel Rack Cover ---
    bm_m = bmesh.new()
    # Twin Rolled-Up Bay Shutter Drums + Half-Rolled Slatted Shutter Curtains & Jamb Channels
    for bx, bottom_y in ((-2.40, 3.25), (2.40, 3.15)):
        _gltf_cyl(bm_m, 0.24, 0.24, 3.74, bx, 3.76, 4.46, segs=8, rot=(0.0, math.pi * 0.5, 0.0))
        _gltf_box(bm_m, bx - 1.80, bx + 1.80, bottom_y, 3.62, 4.18, 4.30)  # shutter curtain (clear >= 3.07m!)
    for jx in (-4.22, -0.58, 0.58, 4.22):
        _gltf_box(bm_m, jx - 0.06, jx + 0.06, 0.08, 3.62, 4.16, 4.34)

    # 4 Interior Steel Roof Portal Trusses (y = 4.12..5.46m) + Ridge Beam
    for tx in (-4.85, -1.65, 1.65, 4.85):
        _gltf_box(bm_m, tx - 0.10, tx + 0.10, 4.08, 4.22, -3.95, 3.95)  # bottom tie chord
        _gltf_strut(bm_m, (tx, 4.22, -3.95), (tx, 5.44, 0.0), 0.14, 0.18)
        _gltf_strut(bm_m, (tx, 4.22, 3.95), (tx, 5.44, 0.0), 0.14, 0.18)
        _gltf_box(bm_m, tx - 0.07, tx + 0.07, 4.22, 5.40, -0.07, 0.07)  # king post
    _gltf_box(bm_m, -5.25, 5.25, 5.34, 5.50, -0.10, 0.10)  # ridge beam

    # Interior Heavy Workshop Workbench along -X wall (1.05m low cover: x in [-5.00, -4.15], z in [-3.40, +0.60])
    _gltf_box(bm_m, -5.00, -4.15, 0.94, 1.05, -3.40, 0.60)  # steel tabletop
    _gltf_box(bm_m, -4.96, -4.22, 0.30, 0.40, -3.35, 0.55)  # lower shelf
    for lz in (-3.32, -1.40, 0.52):
        _gltf_box(bm_m, -4.98, -4.88, 0.08, 0.94, lz - 0.05, lz + 0.05)
        _gltf_box(bm_m, -4.28, -4.18, 0.08, 0.94, lz - 0.05, lz + 0.05)

    # Interior Freestanding Tactical Steel Parts Rack Cover (1.15m low cover: x in [-0.40, +2.20], z in [-2.00, -1.25])
    _gltf_box(bm_m, -0.40, 2.20, 1.04, 1.15, -2.00, -1.25)  # top steel deck
    _gltf_box(bm_m, -0.36, 2.16, 0.54, 0.64, -1.96, -1.29)  # mid shelf
    _gltf_box(bm_m, -0.36, 2.16, 0.12, 0.22, -1.96, -1.29)  # lower shelf
    for rx in (-0.36, 0.90, 2.16):
        for rz in (-1.96, -1.29):
            _gltf_box(bm_m, rx - 0.04, rx + 0.04, 0.08, 1.04, rz - 0.04, rz + 0.04)

    # Exterior compressed-air tank tucked cleanly inside -5.80m eave + roof exhaust stack
    _gltf_cyl(bm_m, 0.18, 0.18, 1.38, -5.62, 0.72, -3.10, segs=8)
    _gltf_cyl(bm_m, 0.14, 0.14, 0.72, -3.10, 5.20, -1.60, segs=8)

    new_mesh_obj("Garage_Metal", bm_m, "pbr_rusted_metal", smooth=False, uv_scale=0.33, recess_zones=recess)

    # --- 4. High Workshop Clerestory Windows (-X & -Z walls, inset 2cm from concrete sills/lintels) ---
    bm_w = bmesh.new()
    _gltf_box(bm_w, -5.36, -5.18, 2.37, 3.43, -3.55, 3.55)
    _gltf_box(bm_w, -4.65, 4.65, 2.37, 3.43, -4.26, -4.08)
    new_mesh_obj("Garage_Windows", bm_w, "pbr_window_facade", smooth=False, ground_ao=False, uv_scale=0.32, tint=(0.84, 0.88, 0.92))

    # --- 5. Dark Alloy: Rolling Tool Chest, Engine Block Cover Weight & Overhead Shop Lights ---
    bm_d = bmesh.new()
    _gltf_box(bm_d, -4.92, -4.24, 0.08, 0.94, -2.95, -1.75)  # tool chest tucked under workbench
    _gltf_box(bm_d, 0.15, 1.05, 0.64, 1.04, -1.88, -1.36)    # heavy crate/engine core in steel rack
    for lx in (-2.40, 2.40):
        _gltf_box(bm_d, lx - 0.85, lx + 0.85, 3.96, 4.08, -0.35, -0.10)  # overhead shop-light housings
    new_mesh_obj("Garage_DarkAlloy", bm_d, "pbr_dark_alloy", smooth=False, uv_scale=0.34)

    export_glb("building_garage_enterable.glb")


# ------------------------------------------------------------------------------
# E5. YARD FENCE SEGMENT (6.00m W(X) x 1.85m H(Y) x 0.35m D(Z), 120-240 tris)
#     Weathered neighborhood concrete-post & corrugated/rusted boundary wall
#     with subtle broken gaps — engineered for InstancedMesh batching along blocks!
# ------------------------------------------------------------------------------
def build_yard_fence_segment():
    clear_scene(arch=True)

    # --- 1. Concrete: Footing Curbs (between posts, zero overlap!) + 3 Posts w/ Stepped Caps ---
    bm_c = bmesh.new()
    _gltf_box(bm_c, -2.76, -0.11, 0.00, 0.28, -0.13, 0.13)  # left bay bottom curb
    _gltf_box(bm_c, 0.11, 2.76, 0.00, 0.28, -0.13, 0.13)    # right bay bottom curb
    for px in (-2.87, 0.00, 2.87):
        _gltf_box(bm_c, px - 0.11, px + 0.11, 0.00, 1.74, -0.15, 0.15)  # post shaft
        _gltf_box(bm_c, px - 0.13, px + 0.13, 1.74, 1.85, -0.175, 0.175)  # stepped cap (exact 1.85m H, 0.35m D!)
    new_mesh_obj("YardFence_Concrete", bm_c, "pbr_concrete", smooth=False, uv_scale=0.30)

    # --- 2. Corrugated Weathered Fence Panels (with subtle broken sightline gaps!) ---
    bm_cor = bmesh.new()
    # Left bay ([-2.76..-0.11]): intact sheet + slightly sagging lower sheet leaving a weathered top notch
    _gltf_box(bm_cor, -2.76, -1.46, 0.26, 1.72, -0.02, 0.04)
    _gltf_box(bm_cor, -1.42, -0.12, 0.26, 1.54, -0.03, 0.03, rot=(0.04, 0.02, 0.0))
    # Right bay ([+0.11..+2.76]): intact sheet + slightly warped sheet leaving a narrow 0.18m vertical crack
    _gltf_box(bm_cor, 0.12, 1.34, 0.26, 1.70, -0.02, 0.04)
    _gltf_box(bm_cor, 1.52, 2.76, 0.26, 1.66, -0.04, 0.02, rot=(-0.05, -0.02, 0.0))
    new_mesh_obj("YardFence_Corrugated", bm_cor, "pbr_corrugated", smooth=False, uv_scale=0.32)

    # --- 3. Rusted Metal: Horizontal Angle-Iron Backing Rails, Top Tension Wire & Exposed Struts ---
    bm_m = bmesh.new()
    _gltf_box(bm_m, -2.80, 2.80, 0.62, 0.70, -0.10, -0.04)  # lower horizontal rail
    _gltf_box(bm_m, -2.80, 2.80, 1.42, 1.50, -0.10, -0.04)  # upper horizontal rail
    _gltf_box(bm_m, -2.86, 2.86, 1.78, 1.82, -0.02, 0.02)   # top security wire / tie bar
    # Bent rusted angle struts visible across the broken gaps
    _gltf_box(bm_m, -0.82, -0.74, 0.66, 1.74, -0.09, -0.03, rot=(0.0, 0.08, 0.0))
    _gltf_box(bm_m, 1.40, 1.47, 0.28, 1.56, -0.08, -0.02, rot=(0.0, -0.06, 0.0))
    new_mesh_obj("YardFence_Metal", bm_m, "pbr_rusted_metal", smooth=False, uv_scale=0.35)

    export_glb("yard_fence_segment.glb")


# ------------------------------------------------------------------------------
# E6. ROAD SIGN GANTRY (16.0m W(X) x 8.2m H(Y) x 1.8m D(Z), 250-450 tris)
#     Towering weathered steel highway/boulevard overhead truss sign gantry:
#     - Truss columns at x = +/-7.60m (14.40m clear drive span across 2-lane avenue!)
#     - Clear drive-under headroom y = 0.00..6.20m
#     - Overhead Warren steel box-truss bridge + tilted emerald highway signboards
# ------------------------------------------------------------------------------
def build_road_sign_gantry():
    clear_scene(arch=True)

    # --- 1. Concrete Highway Crash Footing Pedestals at x = +/-7.60m ---
    bm_c = bmesh.new()
    for sx in (-7.60, 7.60):
        _gltf_box(bm_c, sx - 0.40, sx + 0.40, 0.00, 0.78, -0.90, 0.90)  # exact 16.00m W x 1.80m D!
    new_mesh_obj("GantrySign_Concrete", bm_c, "pbr_concrete", smooth=False, uv_scale=0.28)

    # --- 2. Rusted Metal: Twin Lattice Truss Masts + Overhead Box-Truss Bridge (288 tris) ---
    bm_m = bmesh.new()
    for sx in (-7.60, 7.60):
        # Twin vertical steel mast chords at z = +/-0.52 (cap 3cm proud above top chord at y=7.55)
        for sz in (-0.52, 0.52):
            _gltf_box(bm_m, sx - 0.11, sx + 0.11, 0.78, 7.55, sz - 0.11, sz + 0.11)
        # 2 horizontal mast cross-ties + 1 diagonal X-brace per leg
        for ty in (3.10, 6.28):
            _gltf_box(bm_m, sx - 0.08, sx + 0.08, ty - 0.08, ty + 0.08, -0.41, 0.41)
        _gltf_strut(bm_m, (sx, 0.85, -0.50), (sx, 3.10, 0.50), 0.11, 0.11)
        _gltf_strut(bm_m, (sx, 3.10, 0.50), (sx, 6.26, -0.50), 0.11, 0.11)

    # 4 Overhead Longitudinal Box-Truss Chords (y = 6.30 & 7.42 -> clear headroom >= 6.20m!)
    for ty in (6.30, 7.42):
        for sz in (-0.50, 0.50):
            _gltf_box(bm_m, -7.85, 7.85, ty - 0.10, ty + 0.10, sz - 0.10, sz + 0.10)

    # Warren diagonal truss bracing on front & rear faces (8 struts + 2 center verticals)
    for sz in (-0.50, 0.50):
        _gltf_strut(bm_m, (-7.50, 6.34, sz), (-3.80, 7.38, sz), 0.11, 0.11)
        _gltf_strut(bm_m, (-3.80, 7.38, sz), (0.00, 6.34, sz), 0.11, 0.11)
        _gltf_strut(bm_m, (0.00, 6.34, sz), (3.80, 7.38, sz), 0.11, 0.11)
        _gltf_strut(bm_m, (3.80, 7.38, sz), (7.50, 6.34, sz), 0.11, 0.11)
    # 2 top cross-ties bridging front & rear chords
    for tx in (-3.80, 3.80):
        _gltf_box(bm_m, tx - 0.08, tx + 0.08, 7.34, 7.48, -0.50, 0.50)

    new_mesh_obj("GantrySign_Metal", bm_m, "pbr_rusted_metal", smooth=False, uv_scale=0.32)

    # --- 3. Dark Alloy: Highway Signboard Frames & Top Overhanging Sign Lamp Hoods (48 tris) ---
    bm_d = bmesh.new()
    # Left highway signboard frame (intact, facing +Z)
    _gltf_box(bm_d, -6.10, -0.70, 6.28, 8.12, 0.58, 0.72)
    # Right highway signboard frame (storm-damaged sag tilted by -0.060 rad -> top reaches 8.20m, bottom >= 6.25m!)
    _gltf_box(bm_d, 0.95, 5.75, 6.40, 8.06, 0.58, 0.72, rot=(0.0, -0.060, 0.0))
    # Overhanging top sign lamp hoods along upper front edge (z up to +0.90m, y <= 8.16m!)
    _gltf_box(bm_d, -5.00, -1.80, 8.04, 8.12, 0.72, 0.90)
    _gltf_box(bm_d, 1.70, 4.90, 7.98, 8.06, 0.72, 0.90, rot=(0.0, -0.060, 0.0))
    new_mesh_obj("GantrySign_DarkAlloy", bm_d, "pbr_dark_alloy", smooth=False, ground_ao=False, uv_scale=0.35)

    # --- 4. Painted Chassis: Weathered Non-Emissive Highway Green Sign Panels (24 tris) ---
    bm_p = bmesh.new()
    _gltf_box(bm_p, -5.96, -0.84, 6.40, 8.00, 0.71, 0.77)
    _gltf_box(bm_p, 1.09, 5.61, 6.52, 7.94, 0.71, 0.77, rot=(0.0, -0.060, 0.0))
    panels_obj = new_mesh_obj(
        "GantrySign_Panels", bm_p, "pbr_painted_chassis", smooth=False, ground_ao=False, uv_scale=0.35
    )
    # Apply exact unclamped dark linear highway-green vertex tint (0.07, 0.22, 0.14) preserving baked AO
    for item in panels_obj.data.color_attributes[0].data:
        c = item.color
        item.color = (c[0] * 0.07, c[1] * 0.22, c[2] * 0.14, 1.0)

    # --- 5. Painted Chassis: Faded Weathered Off-White/Ash Route Legend & Trim Strips (48 tris) ---
    bm_l = bmesh.new()
    # Left signboard route destination & sub-route legend bars
    _gltf_box(bm_l, -5.48, -1.32, 7.34, 7.50, 0.76, 0.80)
    _gltf_box(bm_l, -5.48, -2.60, 6.84, 6.96, 0.76, 0.80)
    # Right signboard route destination & sub-route legend bars (matched to -0.060 rad sag tilt)
    _gltf_box(bm_l, 1.54, 5.14, 7.375, 7.525, 0.76, 0.80, rot=(0.0, -0.060, 0.0))
    _gltf_box(bm_l, 1.565, 4.065, 6.902, 7.012, 0.76, 0.80, rot=(0.0, -0.060, 0.0))
    new_mesh_obj(
        "GantrySign_Legend",
        bm_l,
        "pbr_painted_chassis",
        smooth=False,
        ground_ao=False,
        uv_scale=0.35,
        tint=(0.48, 0.50, 0.46),
    )

    # --- 6. Emissive Amber: Two Subtle 0.14m Hazard Beacon Lamps Tucked Under Top Sign Hoods (24 tris) ---
    bm_a = bmesh.new()
    _gltf_box(bm_a, -3.47, -3.33, 7.90, 8.04, 0.78, 0.89)
    _gltf_box(bm_a, 3.234, 3.374, 7.840, 7.980, 0.78, 0.89, rot=(0.0, -0.060, 0.0))
    new_mesh_obj("GantrySign_Beacons", bm_a, "pbr_emissive_amber", smooth=False, ground_ao=False, uv_scale=0.35)

    export_glb("road_sign_gantry.glb")


# ==============================================================================
# 8. V4 INTERSTITIAL ARCHITECTURE, STREET DETAILS & CONTEXTUAL CONTAINERS (18)
#    Authored in exact glTF (X, Y-up, Z) metric space:
#    - 0 embedded PNGs, ONLY existing 21 shared pbr_* materials
#    - Linear COLOR_0 baked AO, metric 0.28-0.34 UV/m, 0 coplanar Z-fighting
# ==============================================================================

def _build_vert_tints(bm: bmesh.types.BMesh, tag_map: dict[bmesh.types.BMVert, tuple[float, float, float]]) -> dict[int, tuple[float, float, float]]:
    bm.verts.ensure_lookup_table()
    return {i: tag_map[v] for i, v in enumerate(bm.verts) if v in tag_map}


def _tag_verts(tag_map: dict[bmesh.types.BMVert, tuple[float, float, float]], verts, rgb: tuple[float, float, float]):
    for v in verts:
        tag_map[v] = rgb


# ------------------------------------------------------------------------------
# V1. BUILDING BODEGA DINER (12.40m W(X) x 5.20m H(Y) x 9.20m D(Z), ~680 tris)
#     Enterable corner neighborhood pharmacy / diner / bodega:
#     - Wide open +Z front entrance: X in [-1.60, +1.60] (3.20m W >= 3.0m, 2.94m H)
#     - Wide open -X side alley exit: Z in [-1.30, +1.30] (2.60m W >= 2.4m, 2.87m H)
#     - Interior bodega L-counter (X in [+1.20, +5.10], Z in [-2.65, -0.75], Y=1.10m low cover)
#     - Interior diner booth & table (X in [-5.15, -2.55], Z in [+1.45, +2.95], Y=1.10m low cover)
#     - Solid blocksOverhead roof slab at Y in [3.60, 4.02] + striped +Z storefront awning
# ------------------------------------------------------------------------------
def build_building_bodega_diner():
    clear_scene(arch=True)
    recess = [
        _gltf_recess(-5.55, 5.55, 0.0, 3.62, -4.05, 3.15, 0.74),
        _gltf_recess(-5.90, 5.90, 0.0, 3.20, 3.15, 4.60, 0.86),
    ]

    # --- 1. Concrete: Floor Slab, Sidewalk Apron, Roof Slab, Piers, Kick-Walls & Coping ---
    bm_c = bmesh.new()
    # Flush interior floor slab + front sidewalk apron + -X alley threshold (non-overlapping!)
    _gltf_box(bm_c, -6.00, 6.00, 0.00, 0.08, -4.50, 3.60)
    _gltf_box(bm_c, -6.00, 6.00, 0.00, 0.05, 3.60, 4.56)
    _gltf_box(bm_c, -6.20, -6.00, 0.00, 0.05, -1.50, 1.50)

    # Solid blocksOverhead Roof Slab at Y = 3.60..4.02m (spans exact X=[-6.20, +6.20], Z=[-4.60, +3.72])
    _gltf_box(bm_c, -6.20, 6.20, 3.60, 4.02, -4.60, 3.72)

    # Front (+Z: Z in [+3.15, +3.60]) structural corner piers, door jambs, low kick-walls & header
    _gltf_box(bm_c, -6.00, -5.20, 0.08, 3.02, 3.15, 3.60)  # front-left corner pier
    _gltf_box(bm_c, 5.20, 6.00, 0.08, 3.02, 3.15, 3.60)    # front-right corner pier
    _gltf_box(bm_c, -2.10, -1.60, 0.08, 3.02, 3.15, 3.60)  # left entrance jamb (door X >= -1.60)
    _gltf_box(bm_c, 1.60, 2.10, 0.08, 3.02, 3.15, 3.60)    # right entrance jamb (door X <= +1.60)
    _gltf_box(bm_c, -5.20, -2.10, 0.08, 0.98, 3.15, 3.60)  # diner window low kick-wall (0.98m low cover)
    _gltf_box(bm_c, 2.10, 5.20, 0.08, 0.98, 3.15, 3.60)    # pharmacy display low kick-wall (0.98m low cover)
    _gltf_box(bm_c, -6.00, 6.00, 3.02, 3.60, 3.15, 3.60)   # continuous front header lintel

    # Side (-X) alley exit concrete lintel & right (+X) window sill band
    _gltf_box(bm_c, -6.04, -5.53, 2.95, 3.18, -1.38, 1.38)
    _gltf_box(bm_c, 5.53, 6.06, 1.24, 1.36, -3.40, 2.50)

    # Corner crown coping cap peaking at exact Y = 5.20m!
    _gltf_box(bm_c, -3.50, 3.50, 5.06, 5.20, 3.14, 3.66)
    new_mesh_obj("Bodega_Concrete", bm_c, "pbr_concrete", smooth=False, uv_scale=0.30, recess_zones=recess)

    # --- 2. Brick Ruin: Side/Rear Masonry Walls & Stepped Corner Storefront Parapet ---
    bm_b = bmesh.new()
    # Rear Wall (-Z: Z in [-4.50, -4.05]) solid full width X in [-6.00, +6.00]
    _gltf_box(bm_b, -6.00, 6.00, 0.08, 3.60, -4.50, -4.05)

    # Left Wall (-X: X in [-6.00, -5.55], strictly between rear & front Z in [-4.05, +3.15])
    # Leaves wide 2.60m side alley doorway Z in [-1.30, +1.30], Y in [0.08, 2.95]!
    _gltf_box(bm_b, -6.00, -5.55, 0.08, 3.60, -4.05, -1.30)
    _gltf_box(bm_b, -6.00, -5.55, 0.08, 3.60, 1.30, 3.15)
    _gltf_box(bm_b, -6.00, -5.55, 3.18, 3.60, -1.30, 1.30)

    # Right Wall (+X: X in [+5.55, +6.00], Z in [-4.05, +3.15]) with 2 recessed high exterior windows
    _gltf_box(bm_b, 5.55, 6.00, 0.08, 1.24, -4.05, 3.15)
    _gltf_box(bm_b, 5.55, 6.00, 2.76, 3.60, -4.05, 3.15)
    _gltf_box(bm_b, 5.55, 6.00, 1.36, 2.76, -4.05, -3.20)
    _gltf_box(bm_b, 5.55, 6.00, 1.36, 2.76, -0.95, 0.15)
    _gltf_box(bm_b, 5.55, 6.00, 1.36, 2.76, 2.35, 3.15)

    # Stepped Rooftop Brick Parapet Walls (non-overlapping corners!)
    _gltf_box(bm_b, -6.04, 6.04, 4.02, 4.68, 3.22, 3.58)     # full front parapet base
    _gltf_box(bm_b, -3.40, 3.40, 4.68, 5.06, 3.22, 3.58)     # central crown pediment
    _gltf_box(bm_b, -6.04, 6.04, 4.02, 4.46, -4.52, -4.16)   # rear parapet
    _gltf_box(bm_b, -6.04, -5.68, 4.02, 4.54, -4.16, 3.22)   # left parapet
    _gltf_box(bm_b, 5.68, 6.04, 4.02, 4.54, -4.16, 3.22)     # right parapet
    new_mesh_obj("Bodega_Brick", bm_b, "pbr_brick_ruin", smooth=False, uv_scale=0.30, recess_zones=recess)

    # --- 3. Window Facade: Surviving Corner Storefront Glass & +X High Window Backing ---
    bm_w = bmesh.new()
    _gltf_box(bm_w, 5.60, 5.76, 1.36, 2.76, -3.20, 2.35)
    _gltf_box(bm_w, -5.20, -4.25, 0.98, 3.02, 3.33, 3.41)
    _gltf_box(bm_w, 4.25, 5.20, 0.98, 3.02, 3.33, 3.41)
    new_mesh_obj("Bodega_Windows", bm_w, "pbr_window_facade", smooth=False, ground_ao=False, uv_scale=0.32, tint=(0.84, 0.88, 0.92))

    # --- 4. Painted Chassis: 5-Stripe Sloped Storefront Awning (+Z to +4.60m) & Corner Fascia Sign ---
    bm_p = bmesh.new()
    ptints: dict[bmesh.types.BMVert, tuple[float, float, float]] = {}
    burgundy = (0.80, 0.23, 0.19)
    cream = (0.93, 0.90, 0.82)
    awn_len = math.hypot(0.98, 0.36)
    awn_ang = math.atan2(0.36, 0.98)
    for i in range(5):
        cx = -4.68 + i * 2.34
        col = burgundy if (i % 2 == 0) else cream
        vs = add_box_bm(bm_p, size=(2.34, awn_len, 0.08), loc=(cx, -4.09, 3.34), rot=(awn_ang, 0.0, 0.0))
        _tag_verts(ptints, vs, col)
    # Weathered storefront sign board on upper front pediment (proud of brick at Z=3.58..3.66)
    vs_sign = _gltf_box(bm_p, -3.05, 3.05, 4.20, 4.92, 3.58, 3.66)
    _tag_verts(ptints, vs_sign, (0.24, 0.42, 0.36))
    vs_trim = _gltf_box(bm_p, -2.75, 2.75, 4.48, 4.66, 3.66, 3.70)
    _tag_verts(ptints, vs_trim, cream)
    new_mesh_obj(
        "Bodega_AwningSign", bm_p, "pbr_painted_chassis",
        smooth=False, uv_scale=0.32, per_vert_tints=_build_vert_tints(bm_p, ptints), recess_zones=recess,
    )

    # --- 5. Rusted Metal: Interior L-Counter & Diner Booth (1.10m Low Cover), Mullions & Rooftop HVAC ---
    bm_m = bmesh.new()
    # Bodega / Pharmacy L-Counter (rear-right: X in [+1.20, +5.10], Z in [-2.65, -0.75], exact 1.10m H)
    _gltf_box(bm_m, 1.24, 5.06, 0.08, 1.02, -2.61, -1.99)   # main counter base
    _gltf_box(bm_m, 1.20, 5.10, 1.02, 1.10, -2.65, -1.95)   # main steel countertop
    _gltf_box(bm_m, 1.24, 1.86, 0.08, 1.02, -1.99, -0.79)   # L-return base
    _gltf_box(bm_m, 1.20, 1.90, 1.02, 1.10, -1.95, -0.75)   # L-return steel top
    _gltf_box(bm_m, 2.30, 2.85, 1.10, 1.38, -2.48, -2.08)   # vintage cash register

    # Diner Booth & Table (front-left window nook: X in [-5.15, -2.55], Z in [+1.45, +2.95], exact 1.10m H)
    _gltf_box(bm_m, -5.15, -2.55, 0.08, 0.48, 1.45, 1.92)   # south-facing booth seat
    _gltf_box(bm_m, -5.15, -2.55, 0.48, 1.10, 1.45, 1.62)   # booth high backrest (1.10m low cover!)
    _gltf_box(bm_m, -5.15, -2.55, 0.08, 0.48, 2.48, 2.95)   # window-side booth seat
    _gltf_box(bm_m, -5.15, -2.55, 0.48, 1.10, 2.78, 2.95)   # window-side backrest (1.10m low cover!)
    _gltf_box(bm_m, -5.05, -2.65, 0.72, 0.78, 1.96, 2.44)   # diner booth tabletop
    _gltf_box(bm_m, -3.95, -3.75, 0.08, 0.72, 2.12, 2.28)   # diner table pedestal

    # Shattered front display window mullions + awning tie-rods + -X alley rain hood + rooftop HVAC
    for mx in (-3.65, 3.65):
        _gltf_box(bm_m, mx - 0.04, mx + 0.04, 0.98, 3.02, 3.33, 3.41)
    for ax in (-5.40, 5.40):
        _gltf_strut(bm_m, (ax, 3.20, 4.48), (ax, 3.85, 3.60), 0.05, 0.05)
    _gltf_box(bm_m, -6.19, -6.00, 3.02, 3.12, -1.48, 1.48, rot=(0.0, -0.12, 0.0))
    _gltf_box(bm_m, -4.40, -2.40, 4.02, 4.90, -2.80, -1.20)
    _gltf_box(bm_m, -3.80, -3.00, 4.90, 5.14, -2.40, -1.60)
    new_mesh_obj("Bodega_Metal", bm_m, "pbr_rusted_metal", smooth=False, uv_scale=0.33, recess_zones=recess)

    export_glb("building_bodega_diner.glb")


# ------------------------------------------------------------------------------
# V2. BUILDING MOTEL STRIP (18.00m W(X) x 6.80m H(Y) x 8.60m D(Z), ~850 tris)
#     Enterable 2-story roadside commuter motel / rowhouse block:
#     - 2 walkable open ground-floor suites on +Z with 2.60m wide doorways:
#       * Room A (West): interior X in [-6.95, +0.48], Z in [-3.75, +1.75], Doorway X in [-4.50, -1.90]
#       * Room B (East): interior X in [+0.92, +8.35], Z in [-3.75, +1.75], Doorway X in [+3.30, +5.90]
#     - Interior bed & desk low cover (0.88-0.95m) + rear bathroom alcoves in both suites
#     - Exterior 2nd-story cantilevered concrete walkway (+Z) & -X end steel/concrete stair
#     - Solid blocksOverhead ceiling/walkway slab (Y in [3.25, 3.58]) & upper roof (Y in [6.26, 6.80])
# ------------------------------------------------------------------------------
def build_building_motel_strip():
    clear_scene(arch=True)
    recess = [
        _gltf_recess(-6.95, 0.48, 0.0, 3.28, -3.75, 1.75, 0.73),
        _gltf_recess(0.92, 8.35, 0.0, 3.28, -3.75, 1.75, 0.73),
        _gltf_recess(-8.90, 8.90, 0.0, 3.28, 2.20, 4.25, 0.85),
    ]

    # --- 1. Concrete: Floor & Breezeway Slab, 2nd-Floor Walkway Slab, Columns, Stairs & Roof ---
    bm_c = bmesh.new()
    # Ground interior floor + covered +Z breezeway sidewalk (non-overlapping!)
    _gltf_box(bm_c, -7.40, 8.80, 0.00, 0.08, -4.20, 4.24)
    _gltf_box(bm_c, -9.00, -7.40, 0.00, 0.08, -1.20, 4.24)

    # Solid blocksOverhead 1st-Floor Ceiling & 2nd-Floor Cantilevered Walkway Slab (Y = 3.25..3.58)
    _gltf_box(bm_c, -7.45, 9.00, 3.25, 3.58, -4.30, 4.26)
    _gltf_box(bm_c, -9.00, -7.45, 3.25, 3.58, -1.20, 1.35)  # top stair landing platform

    # 3 Front Breezeway Columns supporting 2nd-floor balcony (clear of both 2.60m doorways!)
    for cx in (-7.20, 0.70, 8.60):
        _gltf_box(bm_c, cx - 0.18, cx + 0.18, 0.08, 3.25, 3.88, 4.22)
        _gltf_box(bm_c, cx - 0.18, cx + 0.18, 3.58, 6.26, 3.88, 4.22)

    # Exterior -X End Staircase rising from (Z=+3.85, Y=0.08) up to landing (Z=+1.35, Y=3.25)
    for s in range(4):
        sy1 = 0.08 + (s + 1) * (3.17 / 4.0)
        sy0 = sy1 - 0.30
        sz1 = 3.85 - s * (2.50 / 4.0)
        sz0 = sz1 - (2.50 / 4.0)
        _gltf_box(bm_c, -8.88, -7.52, max(0.08, sy0), sy1, sz0, sz1)

    # Ground Front Wall (+Z: Z in [+1.75, +2.20]) — Two 2.60m Wide Open Room Doorways!
    # Room A Doorway: X in [-4.50, -1.90]; Room B Doorway: X in [+3.30, +5.90]
    _gltf_box(bm_c, -1.90, -1.45, 0.08, 2.90, 1.75, 2.20)   # Room A right jamb
    _gltf_box(bm_c, -1.45, 0.48, 0.08, 0.96, 1.75, 2.20)    # Room A window low kick-wall (0.96m cover)
    _gltf_box(bm_c, 0.92, 2.85, 0.08, 0.96, 1.75, 2.20)     # Room B window low kick-wall (0.96m cover)
    _gltf_box(bm_c, 2.85, 3.30, 0.08, 2.90, 1.75, 2.20)     # Room B left jamb
    _gltf_box(bm_c, -7.40, 8.80, 2.90, 3.25, 1.75, 2.20)    # Continuous front lintel beam

    # Interior Rear Bathroom Alcove Partition Walls & Vanity Desks (lowCover = 0.92m)
    _gltf_box(bm_c, -3.25, -2.90, 0.08, 3.25, -3.75, -2.15)  # Room A rear alcove divider
    _gltf_box(bm_c, 4.30, 4.65, 0.08, 3.25, -3.75, -2.15)    # Room B rear alcove divider
    _gltf_box(bm_c, -0.82, 0.42, 0.08, 0.92, -1.35, 0.35)    # Room A desk low cover
    _gltf_box(bm_c, 0.98, 2.22, 0.08, 0.92, -1.35, 0.35)     # Room B desk low cover

    # Upper Roof Overhang Slab (Y = 6.26..6.56, exact X=[-9.00, +9.00], Z=[-4.30, +4.30])
    _gltf_box(bm_c, -9.00, 9.00, 6.26, 6.56, -4.30, 4.30)
    new_mesh_obj("Motel_Concrete", bm_c, "pbr_concrete", smooth=False, uv_scale=0.29, recess_zones=recess)

    # --- 2. Brick Ruin: Ground Suite Perimeter/Party Walls & 2nd-Story Closed Room Facade ---
    bm_b = bmesh.new()
    # Ground front flanking brick piers (X in [-7.40, -4.50], [+0.48, +0.92], [+5.90, +8.80])
    _gltf_box(bm_b, -7.40, -4.50, 0.08, 2.90, 1.75, 2.20)
    _gltf_box(bm_b, 0.48, 0.92, 0.08, 2.90, 1.75, 2.20)
    _gltf_box(bm_b, 5.90, 8.80, 0.08, 2.90, 1.75, 2.20)
    # Ground Rear Wall (-Z: Z in [-4.20, -3.75]) solid full width
    _gltf_box(bm_b, -7.40, 8.80, 0.08, 3.25, -4.20, -3.75)
    # Ground Left (-X), Center Party Wall, and Right (+X) walls (strictly Z in [-3.75, +1.75]!)
    _gltf_box(bm_b, -7.40, -6.95, 0.08, 3.25, -3.75, 1.75)
    _gltf_box(bm_b, 0.48, 0.92, 0.08, 3.25, -3.75, 1.75)
    _gltf_box(bm_b, 8.35, 8.80, 0.08, 3.25, -3.75, 1.75)

    # 2nd-Story Closed Motel Block (Y = 3.58..6.26, X in [-7.40, +8.80], Z in [-4.20, +2.20])
    _gltf_box(bm_b, -7.40, 8.80, 3.58, 6.26, -4.20, -3.75)  # 2nd-story rear wall
    _gltf_box(bm_b, -7.40, -6.95, 3.58, 6.26, -3.75, 1.75)  # 2nd-story left wall
    _gltf_box(bm_b, 8.35, 8.80, 3.58, 6.26, -3.75, 1.75)    # 2nd-story right wall
    # 2nd-Story front wall with recessed window/door bays
    _gltf_box(bm_b, -7.40, 8.80, 5.82, 6.26, 1.75, 2.20)    # upper lintel band
    for x0, x1 in ((-7.40, -5.80), (-2.10, -1.30), (0.30, 1.10), (2.70, 3.50), (7.20, 8.80)):
        _gltf_box(bm_b, x0, x1, 3.58, 5.82, 1.75, 2.20)
    # Below-window spandrels on 2nd floor
    for x0, x1 in ((-4.60, -2.10), (-1.30, 0.30), (1.10, 2.70), (4.70, 7.20)):
        _gltf_box(bm_b, x0, x1, 3.58, 4.46, 1.75, 2.20)
    new_mesh_obj("Motel_Brick", bm_b, "pbr_brick_ruin", smooth=False, uv_scale=0.30, recess_zones=recess)

    # --- 3. Window Facade: 2nd-Story Recessed Dark Glass & Ground Window Corner Shards ---
    bm_w = bmesh.new()
    _gltf_box(bm_w, -6.90, 8.30, 4.46, 5.82, 1.80, 1.98)
    _gltf_box(bm_w, -0.30, 0.48, 0.96, 2.90, 1.94, 2.02)
    _gltf_box(bm_w, 0.92, 1.70, 0.96, 2.90, 1.94, 2.02)
    new_mesh_obj("Motel_Windows", bm_w, "pbr_window_facade", smooth=False, ground_ao=False, uv_scale=0.32, tint=(0.82, 0.87, 0.92))

    # --- 4. Painted Chassis: 2nd-Story Motel Room Doors, Mattresses & Roadside Roof Fascia Crest ---
    bm_p = bmesh.new()
    ptints = {}
    door_teal = (0.26, 0.50, 0.52)
    mattress_col = (0.82, 0.80, 0.74)
    sign_ochre = (0.86, 0.64, 0.24)
    # Two 2nd-story closed motel room doors at X in [-5.80, -4.60] and [+3.50, +4.70]
    for x0, x1 in ((-5.80, -4.60), (3.50, 4.70)):
        vd = _gltf_box(bm_p, x0, x1, 3.58, 5.76, 1.98, 2.08)
        _tag_verts(ptints, vd, door_teal)
    # Interior Motel Bed Mattresses in Room A & Room B (0.64..0.88m low cover!)
    vm1 = _gltf_box(bm_p, -6.60, -4.85, 0.42, 0.68, -1.80, 0.32)
    vm2 = _gltf_box(bm_p, 6.25, 8.00, 0.42, 0.68, -1.80, 0.32)
    _tag_verts(ptints, vm1 + vm2, mattress_col)
    # Roadside "STARLIGHT MOTEL" rooftop fascia crown peaking at exact Y = 6.80m!
    vf1 = _gltf_box(bm_p, -4.20, 5.60, 6.56, 6.80, 3.92, 4.24)
    _tag_verts(ptints, vf1, door_teal)
    vf2 = _gltf_box(bm_p, -3.40, 4.80, 6.62, 6.74, 4.24, 4.29)
    _tag_verts(ptints, vf2, sign_ochre)
    new_mesh_obj(
        "Motel_Painted", bm_p, "pbr_painted_chassis",
        smooth=False, uv_scale=0.31, per_vert_tints=_build_vert_tints(bm_p, ptints), recess_zones=recess,
    )

    # --- 5. Rusted Metal: 2nd-Story Balcony Guardrail, Stair Stringer/Rail, Bed Frames & Through-Wall ACs ---
    bm_m = bmesh.new()
    # 2nd-Story +Z Walkway Guardrail (X in [-7.02, +8.42], Z = 4.16..4.24, Y = 3.58..4.56)
    _gltf_box(bm_m, -7.02, 0.52, 4.48, 4.56, 4.16, 4.24)
    _gltf_box(bm_m, 0.88, 8.42, 4.48, 4.56, 4.16, 4.24)
    _gltf_box(bm_m, -7.02, 0.52, 4.00, 4.06, 4.17, 4.23)
    _gltf_box(bm_m, 0.88, 8.42, 4.00, 4.06, 4.17, 4.23)
    for rx in (-4.80, -2.40, 3.40, 6.20):
        _gltf_box(bm_m, rx - 0.04, rx + 0.04, 3.58, 4.48, 4.17, 4.23)
    # Landing & exterior -X stair guardrails
    _gltf_box(bm_m, -8.98, -8.90, 4.48, 4.56, -1.18, 1.35)
    _gltf_box(bm_m, -8.98, -7.45, 4.48, 4.56, -1.18, -1.10)
    _gltf_strut(bm_m, (-8.94, 1.05, 3.85), (-8.94, 4.52, 1.35), 0.07, 0.07)
    _gltf_strut(bm_m, (-8.94, 0.14, 3.85), (-8.94, 3.30, 1.35), 0.10, 0.18)

    # Interior Steel Bed Frames & Headboards (0.88m low cover) in Room A & Room B
    for x0, x1, hx0, hx1 in ((-6.65, -4.82, -6.65, -6.55), (6.22, 8.05, 7.95, 8.05)):
        _gltf_box(bm_m, x0, x1, 0.08, 0.42, -1.84, 0.35)
        _gltf_box(bm_m, hx0, hx1, 0.42, 0.88, -1.84, 0.35)
    # Through-wall motel room AC boxes under front windows
    _gltf_box(bm_m, -1.20, -0.45, 0.36, 0.82, 2.20, 2.48)
    _gltf_box(bm_m, 1.85, 2.60, 0.36, 0.82, 2.20, 2.48)
    new_mesh_obj("Motel_Metal", bm_m, "pbr_rusted_metal", smooth=False, uv_scale=0.33, recess_zones=recess)

    export_glb("building_motel_strip.glb")


# ------------------------------------------------------------------------------
# V3. FEMA TRIAGE TENT (9.60m W(X) x 3.90m H(Y) x 6.40m D(Z), ~360 tris)
#     Enterable disaster-relief medical triage tent:
#     - Wide 3.40m open +Z and -Z end flaps: X in [-1.70, +1.70], clear height Y in [0.04, 2.75]
#     - Interior medical folding cots & supply table along -X/+X walls (Y <= 0.98m low cover)
#     - Solid blocksOverhead pbr_tactical_fabric canopy + pbr_dark_alloy steel arch ribs
# ------------------------------------------------------------------------------
def build_fema_triage_tent():
    clear_scene(arch=True)
    recess = [_gltf_recess(-4.45, 4.45, 0.0, 3.40, -3.00, 3.00, 0.78)]

    # --- 1. Concrete / Ballast: Rubberized Ground Tarp Runner & 4 Corner Ballast Blocks (60 tris) ---
    bm_c = bmesh.new()
    _gltf_box(bm_c, -4.55, 4.55, 0.00, 0.04, -3.12, 3.12)
    for sx in (-4.68, 4.68):
        for sz in (-2.96, 2.96):
            _gltf_box(bm_c, sx - 0.12, sx + 0.12, 0.00, 0.24, sz - 0.18, sz + 0.18)
    new_mesh_obj("Tent_FloorBallast", bm_c, "pbr_concrete", smooth=False, uv_scale=0.30, recess_zones=recess)

    # --- 2. Tactical Fabric: Side Walls, 3.40m Open End Flaps, Pitched Canopy & Cots (168 tris) ---
    bm_f = bmesh.new()
    # Left (-X) & Right (+X) tent walls (Y = 0.04..2.46, Z in [-3.02, +3.02])
    _gltf_box(bm_f, -4.56, -4.44, 0.04, 2.46, -3.02, 3.02)
    _gltf_box(bm_f, 4.44, 4.56, 0.04, 2.46, -3.02, 3.02)

    # Front (+Z) & Rear (-Z) end walls leaving wide 3.40m open central doorways X in [-1.70, +1.70]!
    for z0, z1 in ((3.02, 3.14), (-3.14, -3.02)):
        _gltf_box(bm_f, -4.56, -1.70, 0.04, 2.46, z0, z1)
        _gltf_box(bm_f, 1.70, 4.56, 0.04, 2.46, z0, z1)

    # End gable triangles above Y=2.76 (clear doorway height 2.72m!) up to ridge Y=3.86m (32 tris)
    gable_prof = [(-4.56, 2.46), (-1.70, 2.76), (1.70, 2.76), (4.56, 2.46), (0.0, 3.86)]
    add_prism_bm(bm_f, gable_prof, 0.12, axis="Y", loc=(0.0, -3.08, 0.0))
    add_prism_bm(bm_f, gable_prof, 0.12, axis="Y", loc=(0.0, 3.08, 0.0))

    # Pitched Canopy Roof Slopes spanning exact Z in [-3.20, +3.20] (6.40m D, peak Y = 3.90m!)
    slope_len = math.hypot(4.62, 1.40)
    slope_ang = math.atan2(1.40, 4.62)
    add_box_bm(bm_f, size=(slope_len, 6.40, 0.08), loc=(-2.31, 0.0, 3.16), rot=(0.0, -slope_ang, 0.0))
    add_box_bm(bm_f, size=(slope_len, 6.40, 0.08), loc=(2.31, 0.0, 3.16), rot=(0.0, slope_ang, 0.0))

    # Interior cot canvas mattresses (3 cots, Y=0.46..0.56)
    _gltf_box(bm_f, -4.08, -2.22, 0.46, 0.56, -2.22, -0.38)
    _gltf_box(bm_f, -4.08, -2.22, 0.46, 0.56, 0.38, 2.22)
    _gltf_box(bm_f, 2.22, 4.08, 0.46, 0.56, 0.48, 2.28)
    new_mesh_obj("Tent_Canopy", bm_f, "pbr_tactical_fabric", smooth=False, uv_scale=0.30, tint=(0.76, 0.80, 0.70), recess_zones=recess)

    # --- 3. Dark Alloy: 2 Interior Steel Portal Arch Ribs, Ridge Purlin, Cot Frames & Table Legs (108 tris) ---
    bm_d = bmesh.new()
    for rz in (-1.05, 1.05):
        for sx in (-1.0, 1.0):
            _gltf_box(bm_d, sx * 4.38 - 0.05, sx * 4.38 + 0.05, 0.04, 2.42, rz - 0.05, rz + 0.05)
            _gltf_strut(bm_d, (sx * 4.38, 2.42, rz), (0.0, 3.80, rz), 0.08, 0.08)
    _gltf_box(bm_d, -0.05, 0.05, 3.74, 3.84, -3.02, 3.02)  # central ridge purlin

    # Cot steel frames / headboards (0.88m low cover) & triage supply table support base
    _gltf_box(bm_d, -4.12, -2.18, 0.04, 0.88, -2.26, -2.16)
    _gltf_box(bm_d, -4.12, -2.18, 0.04, 0.88, 2.16, 2.26)
    _gltf_box(bm_d, 2.18, 4.12, 0.04, 0.88, 2.22, 2.32)
    _gltf_box(bm_d, 2.24, 4.06, 0.04, 0.90, -2.12, 0.02)
    new_mesh_obj("Tent_Frame", bm_d, "pbr_dark_alloy", smooth=False, uv_scale=0.33, recess_zones=recess)

    # --- 4. Painted Chassis: Stainless Triage Table Top (0.98m low cover) & Header Placard (24 tris) ---
    bm_p = bmesh.new()
    ptints = {}
    vt = _gltf_box(bm_p, 2.15, 4.15, 0.90, 0.98, -2.20, 0.10)
    _tag_verts(ptints, vt, (0.88, 0.90, 0.90))
    vb = _gltf_box(bm_p, -1.25, 1.25, 2.82, 3.16, 3.14, 3.19)
    _tag_verts(ptints, vb, (0.88, 0.88, 0.84))
    new_mesh_obj("Tent_TableSign", bm_p, "pbr_painted_chassis", smooth=False, uv_scale=0.32, per_vert_tints=_build_vert_tints(bm_p, ptints))

    export_glb("fema_triage_tent.glb")


# ------------------------------------------------------------------------------
# V4. FEMA CHECKPOINT BOOTH (3.20m W(X) x 2.90m H(Y) x 2.60m D(Z), ~208 tris)
#     Armored highway quarantine guard booth + striped barrier swing-arm
# ------------------------------------------------------------------------------
def build_fema_checkpoint_booth():
    clear_scene(arch=True)

    # Concrete island pad (X in [-1.60, +0.92], Z in [-1.26, +1.26], Y = 0..0.18)
    bm_c = bmesh.new()
    _gltf_box(bm_c, -1.60, 0.92, 0.00, 0.18, -1.26, 1.26)
    new_mesh_obj("Booth_Concrete", bm_c, "pbr_concrete", smooth=False, uv_scale=0.32)

    # Painted Chassis: Guard Booth Body (X in [-1.54, +0.24], Z in [-1.14, +1.14]) + Striped Barrier Arm
    bm_p = bmesh.new()
    ptints = {}
    booth_col = (0.82, 0.84, 0.80)
    red_stripe = (0.86, 0.20, 0.18)
    wht_stripe = (0.94, 0.93, 0.90)

    vb1 = _gltf_box(bm_p, -1.54, 0.24, 0.18, 1.16, -1.14, 1.14)  # lower armored dado cabin
    vb2 = _gltf_box(bm_p, -1.60, 0.32, 2.30, 2.52, -1.30, 1.30)  # overhanging booth roof slab
    _tag_verts(ptints, vb1 + vb2, booth_col)
    # 4 corner steel window mullions (Y = 1.16..2.30)
    for cx in (-1.50, 0.20):
        for cz in (-1.10, 1.10):
            vm = _gltf_box(bm_p, cx - 0.04, cx + 0.04, 1.16, 2.30, cz - 0.04, cz + 0.04)
            _tag_verts(ptints, vm, booth_col)

    # Angled Red/White Striped Barrier Arm hinged at (X=+0.62, Y=1.08), reaching exact X=+1.60m!
    arm_ang = -0.66
    for k in range(4):
        d = 0.175 + k * 0.35
        gx = 0.46 + math.cos(0.66) * d
        gy = 1.06 + math.sin(0.66) * d
        vs = add_box_bm(bm_p, size=(0.35, 0.05, 0.11), loc=(gx, 0.0, gy), rot=(0.0, arm_ang, 0.0))
        _tag_verts(ptints, vs, red_stripe if (k % 2 == 0) else wht_stripe)
    new_mesh_obj("Booth_BodyArm", bm_p, "pbr_painted_chassis", smooth=False, uv_scale=0.32, per_vert_tints=_build_vert_tints(bm_p, ptints))

    # Recessed Tinted Observation Glass Band (Y = 1.16..2.30)
    bm_w = bmesh.new()
    _gltf_box(bm_w, -1.46, 0.16, 1.16, 2.30, -1.06, 1.06)
    new_mesh_obj("Booth_Glass", bm_w, "pbr_window_facade", smooth=False, ground_ao=False, uv_scale=0.32, tint=(0.82, 0.88, 0.92))

    # Dark Alloy: Barrier Gate Pedestal, Counterweight & Rooftop HVAC/Searchlight (peaking at exact Y = 2.90m!)
    bm_d = bmesh.new()
    _gltf_box(bm_d, 0.44, 0.80, 0.18, 1.18, -0.22, 0.22)     # barrier motor housing
    _gltf_box(bm_d, 0.30, 0.44, 0.98, 1.16, -0.14, 0.14)     # counterweight block
    _gltf_box(bm_d, -1.15, -0.15, 2.52, 2.86, -0.75, 0.45)   # rooftop AC unit
    _gltf_cyl(bm_d, 0.14, 0.11, 0.26, -0.05, 2.77, 0.95, segs=8, rot=(math.pi * 0.45, 0.0, 0.0))  # spotlight housing (exact Y = 2.90m!)
    new_mesh_obj("Booth_Hardware", bm_d, "pbr_dark_alloy", smooth=False, uv_scale=0.34)

    export_glb("fema_checkpoint_booth.glb")


# ------------------------------------------------------------------------------
# V5. BUS STOP SHELTER (4.20m W(X) x 2.65m H(Y) x 1.85m D(Z), ~168 tris)
#     Commuter transit shelter (pbr_dark_alloy, pbr_window_facade, bench low cover)
# ------------------------------------------------------------------------------
def build_bus_stop_shelter():
    clear_scene(arch=True)

    # Flush sidewalk pad
    bm_c = bmesh.new()
    _gltf_box(bm_c, -2.10, 2.10, 0.00, 0.05, -0.925, 0.925)
    new_mesh_obj("BusShelter_Pad", bm_c, "pbr_concrete", smooth=False, uv_scale=0.30)

    # Dark Alloy Frame: 4 rear/side tubular posts, sloped roof canopy, ad lightbox frame & interior bench
    bm_d = bmesh.new()
    for px in (-1.96, -0.65, 0.65, 1.96):
        _gltf_box(bm_d, px - 0.05, px + 0.05, 0.05, 2.46, -0.82, -0.72)
    for px in (-1.96, 1.96):
        _gltf_box(bm_d, px - 0.05, px + 0.05, 0.05, 2.54, 0.56, 0.66)
    # Sloped cantilevered transit roof (Y = 2.46 at -Z rising to 2.65 at +Z)
    add_box_bm(bm_d, size=(4.20, 1.85, 0.10), loc=(0.0, 0.0, 2.54), rot=(-0.06, 0.0, 0.0))
    # Right side transit map / ad lightbox frame (X in [+1.88, +2.04])
    _gltf_box(bm_d, 1.88, 2.04, 0.42, 2.22, -0.72, 0.56)
    # Interior Commuter Bench Low Cover (X in [-1.50, +1.05], Y=0.48m seat + 0.88m back bar)
    _gltf_box(bm_d, -1.50, 1.05, 0.44, 0.52, -0.58, -0.16)
    _gltf_box(bm_d, -1.50, 1.05, 0.80, 0.88, -0.68, -0.62)
    for lx in (-1.30, -0.22, 0.85):
        _gltf_box(bm_d, lx - 0.04, lx + 0.04, 0.05, 0.44, -0.46, -0.28)
    new_mesh_obj("BusShelter_Frame", bm_d, "pbr_dark_alloy", smooth=False, uv_scale=0.33)

    # Tempered Glass Back & Left Wind-Screen Panels (inset cleanly between posts!)
    bm_w = bmesh.new()
    _gltf_box(bm_w, -1.91, -0.70, 0.24, 2.34, -0.79, -0.75)
    _gltf_box(bm_w, -0.60, 0.60, 0.24, 2.34, -0.79, -0.75)
    _gltf_box(bm_w, 0.70, 1.88, 0.24, 2.34, -0.79, -0.75)
    _gltf_box(bm_w, -1.98, -1.94, 0.24, 2.38, -0.72, 0.56)
    new_mesh_obj("BusShelter_Glass", bm_w, "pbr_window_facade", smooth=False, ground_ao=False, uv_scale=0.32, tint=(0.82, 0.88, 0.92))

    # Painted Chassis: Route Map Panel & Front Header Strip
    bm_p = bmesh.new()
    ptints = {}
    vh = _gltf_box(bm_p, -2.04, 2.04, 2.50, 2.62, 0.86, 0.925)
    _tag_verts(ptints, vh, (0.22, 0.42, 0.56))
    vm = _gltf_box(bm_p, 1.84, 1.88, 0.54, 2.10, -0.60, 0.44)
    _tag_verts(ptints, vm, (0.86, 0.85, 0.80))
    new_mesh_obj("BusShelter_Sign", bm_p, "pbr_painted_chassis", smooth=False, uv_scale=0.32, per_vert_tints=_build_vert_tints(bm_p, ptints))

    export_glb("bus_stop_shelter.glb")


# ------------------------------------------------------------------------------
# V6. UTILITY POWER POLE (2.40m W(X) x 9.60m H(Y) x 0.80m D(Z), ~156 tris)
#     Timber utility pole + concrete base collar, twin cross-arms at y=7.80m & 8.90m,
#     pole-pig transformer (-Z), and 6 ceramic pin insulators:
#     * Upper wire anchors (y=8.90m arm): (-1.05, 9.14, +0.18), (-0.38, 9.14, +0.18), (+1.05, 9.14, +0.18)
#     * Lower wire anchors (y=7.80m arm): (-1.05, 8.04, +0.19), (+0.38, 8.04, +0.19), (+1.05, 8.04, +0.19)
# ------------------------------------------------------------------------------
def build_utility_power_pole():
    clear_scene(arch=True)

    # Reinforced concrete curb protector collar at base (Y = 0..0.65)
    bm_c = bmesh.new()
    _gltf_cyl(bm_c, 0.23, 0.20, 0.65, 0.0, 0.325, 0.0, segs=8)
    new_mesh_obj("Pole_ConcreteBase", bm_c, "pbr_concrete", smooth=False, uv_scale=0.32)

    # Creosote timber pole shaft (Y = 0.65..9.60) + twin cross-arms at Y = 7.80m & 8.90m (X in [-1.20, +1.20])
    bm_t = bmesh.new()
    _gltf_cyl(bm_t, 0.18, 0.115, 8.95, 0.0, 5.125, 0.0, segs=8)
    _gltf_box(bm_t, -1.20, 1.20, 7.72, 7.88, 0.13, 0.25)  # lower cross-arm centered at y = 7.80m
    _gltf_box(bm_t, -1.20, 1.20, 8.82, 8.98, 0.12, 0.24)  # upper cross-arm centered at y = 8.90m
    new_mesh_obj("Pole_Timber", bm_t, "pbr_ash_earth", smooth=True, uv_scale=0.32, tint=(0.64, 0.58, 0.52))

    # Dark Alloy: Cylindrical Pole-Pig Transformer (Z in [-0.55, -0.13]), V-Braces, Riser Pipe & 6 Ceramic Insulators
    bm_d = bmesh.new()
    dtints = {}
    alloy_col = (0.85, 0.87, 0.90)
    ceramic_col = (0.94, 0.96, 0.98)

    # Pole-pig transformer drum at Y = 6.10..7.05, Z centered at -0.34 (spans Z in [-0.55, -0.13])
    vt1 = _gltf_cyl(bm_d, 0.21, 0.21, 0.92, 0.0, 6.56, -0.34, segs=10)
    vt2 = _gltf_box(bm_d, -0.10, 0.10, 6.22, 6.90, -0.15, 0.00)  # mounting bracket
    vt3 = _gltf_cyl(bm_d, 0.025, 0.025, 6.20, 0.14, 3.75, -0.04, segs=6)  # conduit riser pipe
    # Twin diagonal steel V-braces for both cross-arms
    vb = []
    for y_base, y_arm, z_arm in ((7.24, 7.72, 0.19), (8.34, 8.82, 0.18)):
        vb.extend(_gltf_strut(bm_d, (0.0, y_base, 0.14), (-0.68, y_arm, z_arm), 0.035, 0.02))
        vb.extend(_gltf_strut(bm_d, (0.0, y_base, 0.14), (0.68, y_arm, z_arm), 0.035, 0.02))
    _tag_verts(dtints, vt1 + vt2 + vt3 + vb, alloy_col)

    # 6 Ceramic Pin Insulators (exact wire anchor tips at Y=8.04m and Y=9.14m!)
    ins_anchors = [
        (-1.05, 7.88, 0.19), (0.38, 7.88, 0.19), (1.05, 7.88, 0.19),
        (-1.05, 8.98, 0.18), (-0.38, 8.98, 0.18), (1.05, 8.98, 0.18),
    ]
    for ix, iy0, iz in ins_anchors:
        vi = _gltf_cyl(bm_d, 0.052, 0.034, 0.18, ix, iy0 + 0.09, iz, segs=6)
        _tag_verts(dtints, vi, ceramic_col)
    # Two transformer high-voltage bushings on top of pole-pig
    for bx in (-0.09, 0.09):
        vbush = _gltf_cyl(bm_d, 0.035, 0.022, 0.20, bx, 7.12, -0.34, segs=6)
        _tag_verts(dtints, vbush, ceramic_col)

    new_mesh_obj("Pole_TransformerHardware", bm_d, "pbr_dark_alloy", smooth=True, uv_scale=0.34, per_vert_tints=_build_vert_tints(bm_d, dtints))

    export_glb("utility_power_pole.glb")


# ------------------------------------------------------------------------------
# V7. VEHICLE PICKUP TRUCK (2.15m W(X) x 1.88m H(Y) x 5.15m D(Z), ~320 tris)
#     Tintable pbr_painted_chassis cab (+Z front) + open rear cargo flatbed (-Z)
#     with 1.25m low-cover bedsides hosting searchable Vehicle Trunk loot!
# ------------------------------------------------------------------------------
def build_vehicle_pickup_truck():
    clear_scene(arch=True)

    # --- 1. Tintable Painted Chassis Body (Cab + Hood + Open Rear Cargo Bed Sides & Tailgate) ---
    bm_b = bmesh.new()
    # Front hood & fenders (+Z: Z in [+0.86, +2.50], Y in [0.46, 1.20])
    _gltf_box(bm_b, -0.96, 0.96, 0.62, 1.18, 0.86, 2.48)
    for sx in (-1.0, 1.0):
        # Front & rear flared wheel-arch fenders
        _gltf_box(bm_b, sx * 0.86 if sx > 0 else -1.02, sx * 1.02 if sx > 0 else -0.86, 0.82, 1.16, 1.12, 2.04)
        _gltf_box(bm_b, sx * 0.86 if sx > 0 else -1.02, sx * 1.02 if sx > 0 else -0.86, 0.82, 1.25, -2.02, -1.06)
        # Side mirrors reaching exact X = +/-1.075m (2.15m W)
        x0, x1 = (0.96, 1.075) if sx > 0 else (-1.075, -0.96)
        _gltf_box(bm_b, x0, x1, 1.24, 1.38, 0.72, 0.86)

    # Lower Cab Doors & Sill (Z in [-0.46, +0.86], Y in [0.44, 1.22])
    _gltf_box(bm_b, -0.98, 0.98, 0.44, 1.22, -0.46, 0.86)
    # Cab Roof Panel (Z in [-0.46, +0.58], Y in [1.74, 1.84]) + Hollow A & B/C Pillars!
    _gltf_box(bm_b, -0.88, 0.88, 1.74, 1.84, -0.46, 0.58)
    for sx in (-0.84, 0.84):
        _gltf_strut(bm_b, (sx, 1.20, 0.84), (sx * 0.96, 1.76, 0.54), 0.10, 0.10)   # sloped A-pillar
        _gltf_box(bm_b, sx - 0.05, sx + 0.05, 1.22, 1.74, -0.44, -0.28)            # rear cab C-pillar
    _gltf_box(bm_b, -0.88, 0.88, 1.22, 1.42, -0.46, -0.36)  # rear cab bulkhead below rear window

    # Open Rear Flatbed Cargo Box (Z in [-2.48, -0.48]): hollow interior bed!
    # Left & Right 1.25m low-cover cargo bedsides + front bed bulkhead + slightly ajar tailgate
    _gltf_box(bm_b, -1.00, -0.84, 0.52, 1.25, -2.48, -0.48)
    _gltf_box(bm_b, 0.84, 1.00, 0.52, 1.25, -2.48, -0.48)
    _gltf_box(bm_b, -0.84, 0.84, 0.58, 1.25, -0.60, -0.48)
    # Slightly dropped/ajar tailgate at -Z (angled back ~16 deg for dynamic lootable silhouette!)
    _gltf_box(bm_b, -0.84, 0.84, 0.56, 1.22, -2.52, -2.42, rot=(-0.26, 0.0, 0.0))
    new_mesh_obj("Pickup_Body", bm_b, "pbr_painted_chassis", smooth=False, uv_scale=0.33)

    # --- 2. Dark Alloy & Gunmetal: Chassis, Bed Liner, Bumpers, Grille, Cab Interior, Roll Bar & 4 Tires ---
    bm_d = bmesh.new()
    # Underframe + textured dark bed liner floor (Y = 0.48..0.58) + inner wheel-well tubs
    _gltf_box(bm_d, -0.84, 0.84, 0.42, 0.58, -2.46, 2.35)
    _gltf_box(bm_d, -0.84, -0.62, 0.58, 0.86, -1.96, -1.12)
    _gltf_box(bm_d, 0.62, 0.84, 0.58, 0.86, -1.96, -1.12)
    # Front heavy grille & front/rear steel bumpers (exact Z = -2.575..+2.575 = 5.15m!)
    _gltf_box(bm_d, -0.86, 0.86, 0.66, 1.08, 2.48, 2.54)
    _gltf_box(bm_d, -1.02, 1.02, 0.40, 0.62, 2.42, 2.575)
    _gltf_box(bm_d, -1.02, 1.02, 0.38, 0.56, -2.575, -2.40)
    # Cab dashboard & bench seat visible through hollow cab windows
    _gltf_box(bm_d, -0.82, 0.82, 0.92, 1.18, 0.52, 0.80)
    _gltf_box(bm_d, -0.80, 0.80, 0.62, 1.16, -0.34, -0.06)
    # Tubular Steel Bed Roll-Bar peaking at exact Y = 1.88m (mat_idx=1 gunmetal)
    _gltf_box(bm_d, -0.84, 0.84, 1.80, 1.88, -0.74, -0.64, mat_idx=1)
    for sx in (-0.80, 0.80):
        _gltf_box(bm_d, sx - 0.04, sx + 0.04, 1.25, 1.80, -0.74, -0.64, mat_idx=1)
        _gltf_strut(bm_d, (sx, 1.82, -0.70), (sx, 1.25, -1.45), 0.06, 0.06, mat_idx=1)
    # 4 All-Terrain Tires (r=0.41m) + Gunmetal Wheel Rims
    for sx in (-0.88, 0.88):
        for wz, steer in ((1.58, 0.16), (-1.54, 0.0)):
            _gltf_cyl(bm_d, 0.41, 0.41, 0.26, sx, 0.41, wz, segs=12, rot=(0.0, math.pi * 0.5, steer))
            rx = sx + math.copysign(0.12, sx)
            _gltf_cyl(bm_d, 0.23, 0.23, 0.05, rx, 0.41, wz, segs=10, rot=(0.0, math.pi * 0.5, steer), mat_idx=1)
    new_mesh_obj("Pickup_Details", bm_d, ["pbr_dark_alloy", "pbr_gunmetal"], smooth=False, uv_scale=0.34)

    export_glb("vehicle_pickup_truck.glb")


# ------------------------------------------------------------------------------
# V8. VEHICLE DELIVERY VAN (2.35m W(X) x 2.55m H(Y) x 5.85m D(Z), ~312 tris)
#     Tintable box delivery step-van / FEMA ambulance shell (+Z cab, -Z rear step bumper)
# ------------------------------------------------------------------------------
def build_vehicle_delivery_van():
    clear_scene(arch=True)

    # --- 1. Tintable Painted Chassis: Front Van Cab + Tall Box Cargo / Ambulance Shell ---
    bm_b = bmesh.new()
    # Short sloped van nose & front fenders (+Z: Z in [+2.02, +2.84])
    _gltf_box(bm_b, -1.06, 1.06, 0.52, 1.24, 2.02, 2.84)
    # Lower cab doors & hollow windshield/window cab (Z in [+1.08, +2.02], cab roof Y = 2.24m)
    _gltf_box(bm_b, -1.08, 1.08, 0.48, 1.28, 1.08, 2.02)
    _gltf_box(bm_b, -1.02, 1.02, 2.12, 2.24, 1.08, 1.84)
    for sx in (-0.98, 0.98):
        _gltf_strut(bm_b, (sx, 1.26, 2.00), (sx * 0.96, 2.16, 1.78), 0.10, 0.10)  # A-pillar
        _gltf_box(bm_b, sx - 0.06, sx + 0.06, 1.28, 2.12, 1.08, 1.22)             # B-pillar
        # Side mirrors reaching exact X = +/-1.175m (2.35m W)
        x0, x1 = (1.08, 1.175) if sx > 0 else (-1.175, -1.08)
        _gltf_box(bm_b, x0, x1, 1.38, 1.62, 1.74, 1.88)

    # Box Cargo / Ambulance Shell (X in [-1.14, +1.14], Y in [0.52, 2.48], Z in [-2.72, +1.08])
    _gltf_box(bm_b, -1.14, 1.14, 0.52, 2.48, -2.72, 1.08)
    # Aerodynamic over-cab wind fairing / ambulance brow (Z in [+1.08, +1.68], Y in [2.24, 2.48])
    _gltf_box(bm_b, -1.08, 1.08, 2.24, 2.48, 1.08, 1.68)
    new_mesh_obj("Van_Body", bm_b, "pbr_painted_chassis", smooth=False, uv_scale=0.32)

    # --- 2. Dark Alloy & Gunmetal: Rear Step Bumper, Grille, Tires, Roof Vent & Door Hardware ---
    bm_d = bmesh.new()
    # Underbody chassis rail + Front bumper & grille (+Z = +2.925) + Rear Heavy Step Bumper (-Z = -2.925)
    _gltf_box(bm_d, -0.92, 0.92, 0.40, 0.52, -2.68, 2.68)
    _gltf_box(bm_d, -1.10, 1.10, 0.40, 0.64, 2.76, 2.925)
    _gltf_box(bm_d, -0.94, 0.94, 0.68, 1.12, 2.84, 2.90)
    _gltf_box(bm_d, -1.14, 1.14, 0.36, 0.54, -2.925, -2.72)  # heavy diamond-plate rear step bumper!

    # Cab interior dashboard & twin seats
    _gltf_box(bm_d, -0.92, 0.92, 0.96, 1.24, 1.68, 1.96)
    for sx in (-0.54, 0.54):
        _gltf_box(bm_d, sx - 0.26, sx + 0.26, 0.66, 1.28, 1.18, 1.46)

    # Side aluminum rub-rails, rear barn-door vertical locking bars & roof vent (peaking at Y = 2.55m!)
    for sx in (-1.16, 1.16):
        _gltf_box(bm_d, sx - 0.015, sx + 0.015, 0.98, 1.08, -2.68, 1.04, mat_idx=1)
    for lx in (-0.12, 0.12):
        _gltf_box(bm_d, lx - 0.025, lx + 0.025, 0.58, 2.40, -2.76, -2.72, mat_idx=1)
    _gltf_box(bm_d, -0.58, 0.58, 2.48, 2.55, -0.95, -0.15, mat_idx=1)  # roof ventilator hatch
    _gltf_box(bm_d, -0.72, 0.72, 2.48, 2.55, 1.18, 1.42)               # unlit roof lightbar housing

    # 4 Commercial Van Wheels (r=0.42m) + Gunmetal Hub Rims
    for sx in (-0.96, 0.96):
        for wz in (1.84, -1.58):
            _gltf_cyl(bm_d, 0.42, 0.42, 0.28, sx, 0.42, wz, segs=12, rot=(0.0, math.pi * 0.5, 0.0))
            rx = sx + math.copysign(0.13, sx)
            _gltf_cyl(bm_d, 0.24, 0.24, 0.05, rx, 0.42, wz, segs=10, rot=(0.0, math.pi * 0.5, 0.0), mat_idx=1)
    new_mesh_obj("Van_Details", bm_d, ["pbr_dark_alloy", "pbr_gunmetal"], smooth=False, uv_scale=0.33)

    # Rear cargo door recessed upper observation panes (proud of -2.72 rear door by 2cm)
    bm_w = bmesh.new()
    for wx in (-0.56, 0.56):
        _gltf_box(bm_w, wx - 0.30, wx + 0.30, 1.62, 2.18, -2.745, -2.72)
    new_mesh_obj("Van_RearGlass", bm_w, "pbr_window_facade", smooth=False, ground_ao=False, uv_scale=0.34)

    export_glb("vehicle_delivery_van.glb")


# ------------------------------------------------------------------------------
# V9. DUMPSTER ALLEY BIN (2.10m W(X) x 1.42m H(Y) x 1.55m D(Z), ~132 tris)
#     Heavy commercial steel dumpster (pbr_painted_chassis + pbr_polymer ribbed lids)
# ------------------------------------------------------------------------------
def build_dumpster_alley_bin():
    clear_scene(arch=True)

    # Tintable Painted Steel Hopper Body + Side Forklift Sleeves & Stiffening Ribs
    bm_b = bmesh.new()
    # Main hopper prism with sloped +Z front face (profile in Blender (Y=-Z, Z=Y), extruded along X=1.88m)
    hopper_prof = [
        (0.75, 0.10), (-0.58, 0.10), (-0.775, 1.20), (-0.68, 1.24), (0.75, 1.34),
    ]
    add_prism_bm(bm_b, hopper_prof, 1.88, axis="X", loc=(0.0, 0.0, 0.0))
    # Side forklift fork sleeves reaching exact X = +/-1.05m (2.10m W) + 3 rear/front vertical ribs
    for sx in (-1.0, 1.0):
        x0, x1 = (0.94, 1.05) if sx > 0 else (-1.05, -0.94)
        _gltf_box(bm_b, x0, x1, 0.72, 0.90, -0.62, 0.52)
        rx0, rx1 = (0.94, 0.98) if sx > 0 else (-0.98, -0.94)
        for rz in (-0.55, 0.0, 0.45):
            _gltf_box(bm_b, rx0, rx1, 0.14, 1.24, rz - 0.05, rz + 0.05)
    new_mesh_obj("Dumpster_Body", bm_b, "pbr_painted_chassis", smooth=False, uv_scale=0.33)

    # Polymer Twin Ribbed Flip Lids (left lid closed, right lid slightly popped/ajar; peak Y = 1.42m)
    bm_l = bmesh.new()
    add_box_bm(bm_l, size=(0.90, 1.46, 0.06), loc=(-0.47, 0.02, 1.32), rot=(0.07, 0.0, 0.0))
    for rx in (-0.74, -0.47, -0.20):
        add_box_bm(bm_l, size=(0.08, 1.42, 0.04), loc=(rx, 0.02, 1.36), rot=(0.07, 0.0, 0.0))
    # Right lid propped slightly ajar (~7 deg) reaching exact Y = 1.42m!
    add_box_bm(bm_l, size=(0.90, 1.46, 0.06), loc=(0.47, 0.02, 1.35), rot=(-0.03, 0.0, 0.0))
    for rx in (0.20, 0.47, 0.74):
        add_box_bm(bm_l, size=(0.08, 1.42, 0.04), loc=(rx, 0.02, 1.39), rot=(-0.03, 0.0, 0.0))
    new_mesh_obj("Dumpster_Lids", bm_l, "pbr_polymer", smooth=False, uv_scale=0.34)

    # Dark Alloy Bottom Skids & Rear Lid Hinge Rod
    bm_d = bmesh.new()
    for sx in (-0.76, 0.76):
        _gltf_box(bm_d, sx - 0.08, sx + 0.08, 0.00, 0.10, -0.72, 0.56)
    _gltf_cyl(bm_d, 0.028, 0.028, 1.94, 0.0, 1.35, -0.75, segs=6, rot=(0.0, math.pi * 0.5, 0.0))
    new_mesh_obj("Dumpster_Hardware", bm_d, "pbr_dark_alloy", smooth=False, uv_scale=0.34)

    export_glb("dumpster_alley_bin.glb")


# ------------------------------------------------------------------------------
# V10. SUBURBAN MAILBOX CLUSTER (0.55m W(X) x 1.22m H(Y) x 0.65m D(Z), ~176 tris)
#      Curbside T-post + twin curved suburban rural mailboxes & red signal flag
# ------------------------------------------------------------------------------
def build_suburban_mailbox_cluster():
    clear_scene(arch=True)

    # Dark Alloy Curbside Post, Footing Flange, Cross-Arm Plank & Diagonal Brace
    bm_d = bmesh.new()
    _gltf_box(bm_d, -0.11, 0.11, 0.00, 0.06, -0.11, 0.11)     # base anchor plate
    _gltf_box(bm_d, -0.055, 0.055, 0.06, 0.96, -0.10, 0.01)   # main vertical post
    _gltf_box(bm_d, -0.275, 0.26, 0.90, 0.96, -0.18, 0.18)    # cross-arm mounting board
    _gltf_strut(bm_d, (0.0, 0.56, -0.04), (0.0, 0.90, 0.16), 0.07, 0.07)
    new_mesh_obj("Mailbox_Post", bm_d, "pbr_dark_alloy", smooth=False, uv_scale=0.34)

    # Painted Chassis: Twin Curved Suburban Mailboxes (X in [-0.275, +0.275], Z in [-0.325, +0.325]) + Red Flag
    bm_p = bmesh.new()
    ptints = {}
    box_l_col = (0.82, 0.85, 0.88)
    box_r_col = (0.54, 0.58, 0.54)
    flag_red = (0.88, 0.21, 0.19)

    for mx, col in ((-0.155, box_l_col), (0.145, box_r_col)):
        vb = _gltf_box(bm_p, mx - 0.118, mx + 0.115, 0.96, 1.12, -0.325, 0.30)
        vt = _gltf_cyl(bm_p, 0.115, 0.115, 0.625, mx, 1.10, -0.012, segs=8, rot=(math.pi * 0.5, 0.0, 0.0))
        vp = _gltf_box(bm_p, mx - 0.04, mx + 0.04, 1.14, 1.19, 0.30, 0.325)
        _tag_verts(ptints, vb + vt + vp, col)

    # Raised red mail flag on +X outer side reaching exact X=+0.275, Y=1.22m!
    vf1 = _gltf_box(bm_p, 0.262, 0.275, 1.02, 1.22, 0.14, 0.17)
    vf2 = _gltf_box(bm_p, 0.262, 0.275, 1.15, 1.22, 0.05, 0.14)
    _tag_verts(ptints, vf1 + vf2, flag_red)
    new_mesh_obj("Mailbox_Boxes", bm_p, "pbr_painted_chassis", smooth=True, uv_scale=0.34, per_vert_tints=_build_vert_tints(bm_p, ptints))

    export_glb("suburban_mailbox_cluster.glb")


# ------------------------------------------------------------------------------
# V11. FIRE HYDRANT (0.48m W(X) x 0.86m H(Y) x 0.48m D(Z), ~228 tris)
#      Cast-iron street-corner hydrant (pbr_painted_chassis municipal red + iron caps)
# ------------------------------------------------------------------------------
def build_fire_hydrant():
    clear_scene(arch=True)
    bm = bmesh.new()
    ptints = {}
    hyd_red = (0.84, 0.22, 0.18)
    iron_cap = (0.74, 0.76, 0.78)

    # Base bolting flange + fluted barrel + upper collar + domed bonnet + top pentagon nut (Y = 0..0.86m)
    v_base = _gltf_cyl(bm, 0.19, 0.17, 0.10, 0.0, 0.05, 0.0, segs=8)
    v_body = _gltf_cyl(bm, 0.135, 0.145, 0.50, 0.0, 0.35, 0.0, segs=8)
    v_ring = _gltf_cyl(bm, 0.175, 0.175, 0.06, 0.0, 0.63, 0.0, segs=8)
    v_dome = _gltf_cyl(bm, 0.155, 0.075, 0.14, 0.0, 0.73, 0.0, segs=8)
    _tag_verts(ptints, v_base + v_body + v_ring + v_dome, hyd_red)

    v_nut = _gltf_cyl(bm, 0.036, 0.032, 0.06, 0.0, 0.83, 0.0, segs=6)
    # Front (+Z) large steamer pumper nozzle & rear spine boss (Z in [-0.24, +0.24] = 0.48m)
    v_noz_f = _gltf_cyl(bm, 0.088, 0.082, 0.11, 0.0, 0.44, 0.185, segs=8, rot=(math.pi * 0.5, 0.0, 0.0))
    v_bos_b = _gltf_box(bm, -0.05, 0.05, 0.10, 0.58, -0.24, -0.13)
    _tag_verts(ptints, v_bos_b, hyd_red)
    # Left & Right 2.5-inch hose nozzles reaching exact X = +/-0.24m (0.48m W)
    v_noz_l = _gltf_cyl(bm, 0.062, 0.058, 0.11, -0.185, 0.49, 0.0, segs=8, rot=(0.0, math.pi * 0.5, 0.0))
    v_noz_r = _gltf_cyl(bm, 0.062, 0.058, 0.11, 0.185, 0.49, 0.0, segs=8, rot=(0.0, math.pi * 0.5, 0.0))
    _tag_verts(ptints, v_nut + v_noz_f + v_noz_l + v_noz_r, iron_cap)

    new_mesh_obj("Fire_Hydrant", bm, "pbr_painted_chassis", smooth=True, uv_scale=0.34, per_vert_tints=_build_vert_tints(bm, ptints))
    export_glb("fire_hydrant.glb")


# ------------------------------------------------------------------------------
# V12. STREET SIGN POST (0.95m W(X) x 2.85m H(Y) x 0.95m D(Z), ~140 tris)
#      Galvanized corner post (pbr_gunmetal) + crossed street-name blades & evac sign
# ------------------------------------------------------------------------------
def build_street_sign_post():
    clear_scene(arch=True)

    # Galvanized Corner Post + Base Socket Collar + Blade Brackets (Y = 0..2.85m)
    bm_g = bmesh.new()
    _gltf_cyl(bm_g, 0.095, 0.085, 0.18, 0.0, 0.09, 0.0, segs=8)
    _gltf_cyl(bm_g, 0.038, 0.036, 2.67, 0.0, 1.515, 0.0, segs=8)  # peaks at exact Y = 2.85m!
    _gltf_box(bm_g, -0.06, 0.06, 2.52, 2.56, -0.06, 0.06)
    _gltf_box(bm_g, -0.06, 0.06, 2.74, 2.78, -0.06, 0.06)
    new_mesh_obj("StreetSign_Post", bm_g, "pbr_gunmetal", smooth=True, uv_scale=0.34)

    # Painted Chassis: Crossed Green Street-Name Blades (0.95m X x 0.95m Z) + Diamond Evac Route Sign
    bm_p = bmesh.new()
    ptints = {}
    muni_green = (0.20, 0.46, 0.32)
    legend_wht = (0.90, 0.90, 0.86)
    evac_amber = (0.92, 0.68, 0.18)

    vb_x = _gltf_box(bm_p, -0.475, 0.475, 2.56, 2.74, -0.015, 0.015)
    vb_z = _gltf_box(bm_p, -0.015, 0.015, 2.34, 2.52, -0.475, 0.475)
    _tag_verts(ptints, vb_x + vb_z, muni_green)

    vl_x = _gltf_box(bm_p, -0.36, 0.36, 2.62, 2.68, -0.025, 0.025)
    vl_z = _gltf_box(bm_p, -0.025, 0.025, 2.40, 2.46, -0.36, 0.36)
    _tag_verts(ptints, vl_x + vl_z, legend_wht)

    vd = add_box_bm(bm_p, size=(0.48, 0.024, 0.48), loc=(0.02, -0.06, 1.85), rot=(0.0, math.pi * 0.25, 0.04))
    _tag_verts(ptints, vd, evac_amber)
    new_mesh_obj("StreetSign_Blades", bm_p, "pbr_painted_chassis", smooth=False, uv_scale=0.34, per_vert_tints=_build_vert_tints(bm_p, ptints))

    export_glb("street_sign_post.glb")


# ------------------------------------------------------------------------------
# V13. FALLEN TREE TRUNK (6.80m W(X) x 1.35m H(Y) x 2.10m D(Z), ~338 tris)
#      Storm-uprooted oak trunk (1.12m crouch cover) & flared root ball (pbr_ash_earth)
# ------------------------------------------------------------------------------
def build_fallen_tree_trunk():
    clear_scene(arch=True)
    bm = bmesh.new()
    ttints = {}
    bark_col = (0.72, 0.68, 0.63)
    root_col = (0.52, 0.48, 0.44)

    # Main storm-uprooted gnarled oak trunk sweeping along X from -2.65m to +2.85m (glTF Z=-by, Y=bz)
    trunk_pts = [
        Vector((-2.62, 0.04, 0.56)),
        Vector((-1.40, -0.10, 0.53)),
        Vector((0.00, 0.12, 0.51)),
        Vector((1.35, -0.06, 0.45)),
        Vector((2.55, 0.08, 0.38)),
    ]
    trunk_r = [0.53, 0.47, 0.43, 0.36, 0.25]
    vt = add_tube_path_bm(bm, trunk_pts, trunk_r, segs=7)
    _tag_verts(ttints, vt, bark_col)

    # Upturned Root Ball Mass at -X end (X in [-3.40, -2.35], Y in [0.00, 1.35], Z in [-1.05, +1.05] = 2.10m D!)
    vr_ball = add_sphere_bm(bm, radius=0.66, scale=(0.60, 1.40, 0.98), loc=(-2.80, 0.0, 0.66), segs=8, rings=5)
    _tag_verts(ttints, vr_ball, root_col)
    root_spurs = [
        [Vector((-2.70, 0.0, 0.72)), Vector((-3.12, -0.44, 1.06)), Vector((-3.37, -0.70, 1.31))],
        [Vector((-2.72, 0.15, 0.68)), Vector((-3.16, 0.64, 0.94)), Vector((-3.36, 1.01, 1.10))],
        [Vector((-2.68, -0.20, 0.55)), Vector((-3.08, -0.80, 0.42)), Vector((-3.32, -1.01, 0.18))],
        [Vector((-2.62, 0.25, 0.38)), Vector((-3.04, 0.76, 0.22)), Vector((-3.30, 0.92, 0.05))],
        [Vector((-2.50, -0.18, 0.32)), Vector((-2.94, -0.42, 0.12)), Vector((-3.26, -0.52, 0.05))],
    ]
    for pts in root_spurs:
        vr = add_tube_path_bm(bm, pts, [0.17, 0.10, 0.038], segs=5)
        _tag_verts(ttints, vr, root_col)

    # 3 Shattered Upper Crown Limbs at +X end reaching exact X=+3.40m, Y=1.18m!
    crown_limbs = [
        ([Vector((1.85, -0.04, 0.52)), Vector((2.66, -0.48, 0.84)), Vector((3.36, -0.76, 1.15))], [0.21, 0.13, 0.045]),
        ([Vector((2.15, 0.06, 0.42)), Vector((2.86, 0.56, 0.58)), Vector((3.35, 0.84, 0.72))], [0.18, 0.11, 0.042]),
        ([Vector((0.45, 0.10, 0.62)), Vector((1.10, 0.52, 0.92)), Vector((1.65, 0.76, 1.12))], [0.15, 0.09, 0.038]),
    ]
    for pts, rads in crown_limbs:
        vc = add_tube_path_bm(bm, pts, rads, segs=5)
        _tag_verts(ttints, vc, bark_col)

    # Clamp ground floor cleanly to Z >= 0.00 so minY == 0.00m!
    for v in bm.verts:
        if v.co.z < 0.0:
            v.co.z = 0.0

    new_mesh_obj("Fallen_Tree", bm, "pbr_ash_earth", smooth=True, uv_scale=0.32, per_vert_tints=_build_vert_tints(bm, ttints))
    export_glb("fallen_tree_trunk.glb")


# ------------------------------------------------------------------------------
# V14. PROP MED CABINET (0.85m W(X) x 1.45m H(Y) x 0.42m D(Z), ~316 tris)
#      Grounded clinical pharmacy/bathroom steel-and-glass medicine cabinet on stand
# ------------------------------------------------------------------------------
def build_prop_med_cabinet():
    clear_scene(arch=True)

    # Dark Alloy: Lower Stand Legs, Interior Clinical Shelves, Medicine Bottle Vials & Door Handles
    bm_d = bmesh.new()
    for sx in (-0.39, 0.39):
        for sz in (-0.18, 0.18):
            _gltf_box(bm_d, sx - 0.025, sx + 0.025, 0.00, 0.68, sz - 0.025, sz + 0.025)
    # 2 interior stainless medicine shelves + stocked pill/antiseptic bottles visible behind glass!
    for sy in (0.94, 1.18):
        _gltf_box(bm_d, -0.37, 0.37, sy, sy + 0.025, -0.17, 0.09)
    for bx, by, r, h in ((-0.26, 0.965, 0.036, 0.13), (-0.14, 0.965, 0.030, 0.11), (0.16, 0.965, 0.040, 0.15), (-0.20, 1.205, 0.034, 0.12), (0.08, 1.205, 0.038, 0.13)):
        _gltf_cyl(bm_d, r, r, h, bx, by + h * 0.5, -0.03, segs=6)
    # Door handles on +Z
    _gltf_box(bm_d, -0.05, -0.025, 1.02, 1.14, 0.14, 0.17)
    _gltf_box(bm_d, 0.03, 0.055, 1.02, 1.14, 0.18, 0.21)
    new_mesh_obj("MedCabinet_Frame", bm_d, "pbr_dark_alloy", smooth=False, uv_scale=0.34)

    # Painted Chassis: Enamel White Lower Cabinet + Countertop + Recessed Upper Cabinet Carcass & Medical Cross Emblem
    bm_p = bmesh.new()
    ptints = {}
    enamel_wht = (0.90, 0.93, 0.92)
    med_cross = (0.20, 0.62, 0.50)

    vc1 = _gltf_box(bm_p, -0.37, 0.37, 0.10, 0.68, -0.17, 0.17)       # lower storage cupboard
    vc2 = _gltf_box(bm_p, -0.425, 0.425, 0.68, 0.73, -0.21, 0.21)     # countertop lip (exact 0.85m W x 0.42m D!)
    # Upper hutch carcass (back, left, right, top — hollow front facing +Z!)
    vc3 = _gltf_box(bm_p, -0.40, 0.40, 0.73, 1.37, -0.20, -0.16)      # rear panel
    vc4 = _gltf_box(bm_p, -0.40, -0.36, 0.73, 1.37, -0.16, 0.13)      # left side
    vc5 = _gltf_box(bm_p, 0.36, 0.40, 0.73, 1.37, -0.16, 0.13)        # right side
    vc6 = _gltf_box(bm_p, -0.41, 0.41, 1.37, 1.45, -0.205, 0.15)      # crown header (exact Y = 1.45m!)
    _tag_verts(ptints, vc1 + vc2 + vc3 + vc4 + vc5 + vc6, enamel_wht)

    # Grounded painted medical cross relief on crown header (non-emissive!)
    vx1 = _gltf_box(bm_p, -0.025, 0.025, 1.38, 1.44, 0.15, 0.17)
    vx2 = _gltf_box(bm_p, -0.065, 0.065, 1.398, 1.422, 0.15, 0.165)
    _tag_verts(ptints, vx1 + vx2, med_cross)
    new_mesh_obj("MedCabinet_Body", bm_p, "pbr_painted_chassis", smooth=False, uv_scale=0.34, per_vert_tints=_build_vert_tints(bm_p, ptints))

    # Window Facade: Twin Clinical Glass Doors (left closed flush, right pried slightly ajar!)
    bm_w = bmesh.new()
    _gltf_box(bm_w, -0.35, -0.01, 0.75, 1.35, 0.11, 0.14)
    _gltf_box(bm_w, 0.01, 0.35, 0.75, 1.35, 0.13, 0.16, rot=(0.0, 0.0, -0.14))
    new_mesh_obj("MedCabinet_Glass", bm_w, "pbr_window_facade", smooth=False, ground_ao=False, uv_scale=0.34, tint=(0.84, 0.90, 0.94))

    export_glb("prop_med_cabinet.glb")


# ------------------------------------------------------------------------------
# V15. PROP PANTRY SHELF (1.25m W(X) x 1.55m H(Y) x 0.52m D(Z), ~332 tris)
#      Stocked household/bodega 4-tier metal pantry rack w/ ration tins & cartons
# ------------------------------------------------------------------------------
def build_prop_pantry_shelf():
    clear_scene(arch=True)

    # Rusted Metal: 4 Slotted Angle-Iron Corner Posts, Rear Cross-Braces & 4 Shelf Decks
    bm_m = bmesh.new()
    for sx in (-0.60, 0.60):
        for sz in (-0.235, 0.235):
            _gltf_box(bm_m, sx - 0.025, sx + 0.025, 0.00, 1.55, sz - 0.025, sz + 0.025)
    for sy in (0.14, 0.58, 1.02, 1.44):
        _gltf_box(bm_m, -0.625, 0.625, sy, sy + 0.04, -0.26, 0.26)
    _gltf_strut(bm_m, (-0.58, 0.18, -0.24), (0.58, 1.44, -0.24), 0.025, 0.015)
    _gltf_strut(bm_m, (0.58, 0.18, -0.24), (-0.58, 1.44, -0.24), 0.025, 0.015)
    new_mesh_obj("Pantry_Rack", bm_m, "pbr_rusted_metal", smooth=False, uv_scale=0.34)

    # Painted Chassis: Assorted Canned Ration Tins, Dry-Goods Cartons & Water Jug on Mid/Upper Shelves
    bm_p = bmesh.new()
    ptints = {}
    olive_tin = (0.46, 0.52, 0.38)
    ochre_box = (0.82, 0.68, 0.42)
    red_tin = (0.76, 0.28, 0.22)
    blue_jug = (0.42, 0.58, 0.72)

    vb1 = _gltf_box(bm_p, -0.50, -0.24, 0.62, 0.90, -0.14, 0.12)
    vb2 = _gltf_box(bm_p, -0.20, 0.02, 0.62, 0.86, -0.10, 0.14, rot=(0.0, 0.0, 0.10))
    _tag_verts(ptints, vb1 + vb2, ochre_box)
    vj = _gltf_box(bm_p, 0.20, 0.46, 0.62, 0.94, -0.14, 0.14)
    _tag_verts(ptints, vj, blue_jug)

    for tx, tz, h, col in ((-0.44, 0.04, 0.15, olive_tin), (-0.28, 0.08, 0.15, red_tin), (-0.36, -0.10, 0.16, olive_tin), (0.12, 0.02, 0.16, red_tin), (0.32, 0.05, 0.15, olive_tin)):
        vt = _gltf_cyl(bm_p, 0.062, 0.062, h, tx, 1.06 + h * 0.5, tz, segs=8)
        _tag_verts(ptints, vt, col)
    vb3 = _gltf_box(bm_p, -0.34, 0.10, 1.48, 1.55, -0.14, 0.12)
    _tag_verts(ptints, vb3, ochre_box)
    new_mesh_obj("Pantry_Provisions", bm_p, "pbr_painted_chassis", smooth=False, uv_scale=0.34, per_vert_tints=_build_vert_tints(bm_p, ptints))

    # Concrete / Burlap-Tone Bulk Grain Sacks on Bottom Shelf (Y = 0.18..0.46)
    bm_c = bmesh.new()
    _gltf_box(bm_c, -0.48, -0.04, 0.18, 0.38, -0.18, 0.16)
    _gltf_box(bm_c, 0.04, 0.48, 0.18, 0.34, -0.16, 0.18, rot=(0.0, 0.0, -0.06))
    new_mesh_obj("Pantry_Sacks", bm_c, "pbr_concrete", smooth=False, uv_scale=0.34, tint=(0.82, 0.78, 0.70))

    export_glb("prop_pantry_shelf.glb")


# ------------------------------------------------------------------------------
# V16. PROP TOOLBOX BENCH (1.35m W(X) x 1.12m H(Y) x 0.62m D(Z), ~216 tris)
#      Mechanic's steel workbench w/ vise & red/rusted multi-drawer tool chest
# ------------------------------------------------------------------------------
def build_prop_toolbox_bench():
    clear_scene(arch=True)

    # Dark Alloy: Heavy Steel Workbench Legs, Bench Vise (+Z/-X corner) & Drawer Pulls
    bm_d = bmesh.new()
    for sx in (-0.63, 0.63):
        for sz in (-0.27, 0.27):
            _gltf_box(bm_d, sx - 0.035, sx + 0.035, 0.00, 0.78, sz - 0.035, sz + 0.035)
    _gltf_box(bm_d, -0.56, -0.38, 0.84, 0.98, 0.12, 0.31)
    _gltf_box(bm_d, -0.54, -0.40, 0.90, 1.02, 0.02, 0.12)
    for dy in (0.34, 0.50, 0.66):
        _gltf_box(bm_d, 0.08, 0.54, dy, dy + 0.03, 0.24, 0.27)
    for dy, dz in ((0.90, 0.25), (0.98, 0.19), (1.05, 0.19)):
        _gltf_box(bm_d, 0.12, 0.52, dy, dy + 0.024, dz, dz + 0.025)
    new_mesh_obj("ToolBench_Frame", bm_d, "pbr_dark_alloy", smooth=False, uv_scale=0.34)

    # Rusted Metal: Thick Oil-Stained Steel Worktop (1.35m x 0.62m), Backstop Lip & Lower Shelf
    bm_m = bmesh.new()
    _gltf_box(bm_m, -0.675, 0.675, 0.78, 0.84, -0.31, 0.31)
    _gltf_box(bm_m, -0.675, 0.675, 0.84, 0.94, -0.31, -0.26)
    _gltf_box(bm_m, -0.63, 0.63, 0.14, 0.18, -0.27, 0.27)
    new_mesh_obj("ToolBench_Top", bm_m, "pbr_rusted_metal", smooth=False, uv_scale=0.34)

    # Painted Chassis: Weathered Mechanic-Red Lower 3-Drawer Cabinet + Top Multi-Drawer Tool Chest (Y up to 1.12m!)
    bm_p = bmesh.new()
    mech_red = (0.80, 0.20, 0.17)
    _gltf_box(bm_p, 0.02, 0.60, 0.18, 0.78, -0.24, 0.24)
    _gltf_box(bm_p, 0.06, 0.58, 0.84, 1.12, -0.23, 0.19)
    _gltf_box(bm_p, 0.09, 0.55, 0.86, 0.93, 0.19, 0.25)
    new_mesh_obj("ToolBench_Chests", bm_p, "pbr_painted_chassis", smooth=False, uv_scale=0.34, tint=mech_red)

    export_glb("prop_toolbox_bench.glb")


# ------------------------------------------------------------------------------
# V17. PROP POLICE LOCKER (1.10m W(X) x 1.85m H(Y) x 0.55m D(Z), ~240 tris)
#      Ventilated heavy steel twin-bay police/armory gear locker
# ------------------------------------------------------------------------------
def build_prop_police_locker():
    clear_scene(arch=True)

    # Dark Alloy: Heavy-Gauge Steel Locker Carcass, Sloped Dust Crown & Twin Locker Doors
    bm_d = bmesh.new()
    _gltf_box(bm_d, -0.55, 0.55, 0.00, 0.08, -0.275, 0.25)
    _gltf_box(bm_d, -0.55, 0.55, 0.08, 1.78, -0.275, -0.22)  # rear wall
    _gltf_box(bm_d, -0.55, -0.50, 0.08, 1.78, -0.22, 0.23)   # left side
    _gltf_box(bm_d, 0.50, 0.55, 0.08, 1.78, -0.22, 0.23)     # right side
    _gltf_box(bm_d, -0.02, 0.02, 0.08, 1.78, -0.22, 0.22)    # center bay partition
    _gltf_box(bm_d, -0.55, 0.55, 1.78, 1.85, -0.275, 0.255)  # heavy top cap
    _gltf_box(bm_d, -0.49, -0.03, 0.10, 1.76, 0.22, 0.255)   # Left Locker Door
    _gltf_box(bm_d, 0.03, 0.49, 0.10, 1.76, 0.22, 0.255, rot=(0.0, 0.0, -0.08))  # Right Locker Door (exact Z<=+0.275!)
    new_mesh_obj("PoliceLocker_Body", bm_d, "pbr_dark_alloy", smooth=False, uv_scale=0.33, tint=(0.78, 0.84, 0.90))

    # Gunmetal: Louver Ventilation Grilles, Recessed Padlock Latch Hasps & Interior Armory Rack
    bm_g = bmesh.new()
    for ly in (0.26, 0.36, 1.50, 1.60):
        _gltf_box(bm_g, -0.40, -0.12, ly, ly + 0.04, 0.255, 0.272)
        _gltf_box(bm_g, 0.12, 0.40, ly, ly + 0.04, 0.258, 0.275)
    _gltf_box(bm_g, -0.10, -0.05, 0.88, 1.02, 0.255, 0.275)
    _gltf_box(bm_g, 0.05, 0.10, 0.88, 1.02, 0.258, 0.275)
    _gltf_box(bm_g, 0.02, 0.50, 1.36, 1.40, -0.22, 0.18)
    _gltf_box(bm_g, 0.16, 0.24, 0.10, 1.12, -0.12, -0.04)
    new_mesh_obj("PoliceLocker_Hardware", bm_g, "pbr_gunmetal", smooth=False, uv_scale=0.34)

    export_glb("prop_police_locker.glb")


# ------------------------------------------------------------------------------
# V18. PROP CIVILIAN DUFFEL (0.92m W(X) x 0.46m H(Y) x 0.52m D(Z), ~252 tris)
#      Weatherproof canvas evacuation duffel bag & leaned survival pouch on ground
# ------------------------------------------------------------------------------
def build_prop_civilian_duffel():
    clear_scene(arch=True)

    # Tactical Fabric: Sculpted Stuffed Canvas Evacuation Duffel + Leaned Side Rucksack Pouch
    bm_f = bmesh.new()
    ftints = {}
    duffel_khaki = (0.78, 0.76, 0.64)
    pouch_olive = (0.62, 0.68, 0.58)

    rings = []
    duffel_specs = [
        (-0.46, 0.10, 0.14),
        (-0.38, 0.18, 0.19),
        (-0.18, 0.205, 0.21),
        (0.04, 0.20, 0.205),
        (0.22, 0.175, 0.185),
        (0.29, 0.09, 0.13),
    ]
    for gx, ry, rz in duffel_specs:
        ring = []
        for s in range(10):
            a = (s / 10.0) * math.tau
            ca, sa = math.cos(a), math.sin(a)
            gy = max(0.01, 0.20 + sa * ry)
            gz = -0.02 + ca * rz
            ring.append(Vector((gx, -gz, gy)))
        rings.append(ring)
    vd = add_loft_rings_bm(bm_f, rings, cap_start=True, cap_end=True)
    _tag_verts(ftints, vd, duffel_khaki)

    # Leaned compact daypack / bedroll pouch resting against +X/+Z side (exact X in [-0.46, +0.46], Y in [0, 0.46], Z in [-0.26, +0.26]!)
    vp1 = _gltf_box(bm_f, 0.18, 0.43, 0.02, 0.445, -0.14, 0.23, rot=(0.06, 0.0, 0.12))
    vp2 = _gltf_cyl(bm_f, 0.082, 0.082, 0.44, -0.10, 0.085, -0.178, segs=8, rot=(0.0, math.pi * 0.5, 0.0))
    _tag_verts(ftints, vp1 + vp2, pouch_olive)
    new_mesh_obj("Duffel_Canvas", bm_f, "pbr_tactical_fabric", smooth=True, uv_scale=0.34, per_vert_tints=_build_vert_tints(bm_f, ftints))

    # Polymer: Heavy Black Webbing Wrap Straps, Waterproof Skid Pad & Top Grab Handle
    bm_p = bmesh.new()
    _gltf_box(bm_p, -0.38, 0.22, 0.00, 0.03, -0.20, 0.17)
    for sx in (-0.24, 0.06):
        _gltf_box(bm_p, sx - 0.035, sx + 0.035, 0.02, 0.415, -0.235, 0.205)
    _gltf_box(bm_p, -0.22, 0.04, 0.415, 0.455, -0.06, 0.02)
    _gltf_box(bm_p, -0.30, 0.26, 0.01, 0.05, 0.18, 0.26)
    new_mesh_obj("Duffel_Webbing", bm_p, "pbr_polymer", smooth=False, uv_scale=0.34)

    # Dark Alloy: Heavy Top Zipper Track, End D-Rings & Strap Buckles
    bm_d = bmesh.new()
    _gltf_box(bm_d, -0.36, 0.20, 0.39, 0.415, -0.035, 0.005)
    _gltf_box(bm_d, -0.46, -0.42, 0.18, 0.23, -0.05, 0.02)
    _gltf_box(bm_d, 0.26, 0.30, 0.18, 0.23, -0.05, 0.02)
    new_mesh_obj("Duffel_Hardware", bm_d, "pbr_dark_alloy", smooth=False, uv_scale=0.34)

    export_glb("prop_civilian_duffel.glb")


# ==============================================================================
# MAIN BUILD ENTRYPOINT
# ==============================================================================
def main():
    import sys

    os.makedirs(OUT_DIR, exist_ok=True)
    expansion_builders = [
        build_building_house_enterable,
        build_building_clinic_enterable,
        build_building_gas_station,
        build_building_garage_enterable,
        build_yard_fence_segment,
        build_road_sign_gantry,
    ]
    v4_builders = [
        # 3 Enterable Interstitial Buildings / Shelters
        build_building_bodega_diner,
        build_building_motel_strip,
        build_fema_triage_tent,
        # 10 Logical Interstitial Street, Yard & Road Props
        build_fema_checkpoint_booth,
        build_bus_stop_shelter,
        build_utility_power_pole,
        build_vehicle_pickup_truck,
        build_vehicle_delivery_van,
        build_dumpster_alley_bin,
        build_suburban_mailbox_cluster,
        build_fire_hydrant,
        build_street_sign_post,
        build_fallen_tree_trunk,
        # 5 Grounded Photorealistic Contextual Searchable Container Props
        build_prop_med_cabinet,
        build_prop_pantry_shelf,
        build_prop_toolbox_bench,
        build_prop_police_locker,
        build_prop_civilian_duffel,
    ]
    builders = [
        # 1. Hero & Enterable Architecture (7 + 1 compat alias)
        build_building_storefront_enterable,
        build_building_apartment_shell,
        build_building_warehouse_enterable,
        build_overpass_deck_segment,
        build_cathedral_arch_bay,
        build_cathedral_facade_west,
        build_subway_entrance,
        build_ruined_building,
        # 2. Instanced Vehicles, Cover, Industrial & Clutter + Landmarks (14)
        build_ruined_car,
        build_abandoned_bus,
        build_shipping_container,
        build_shipping_container_open,
        build_sandbag_bunker,
        build_concrete_barricade,
        build_gantry_crane_frame,
        build_quarantine_wall_segment,
        build_streetlight_pole,
        build_traffic_pole,
        build_burn_barrel,
        build_rubble_pile,
        build_dead_tree,
        build_alien_spire,
        # 3. Interactive Objectives, Loot & Extraction Props (4)
        build_extraction_hatch,
        build_loot_crate,
        build_supply_pod,
        build_field_terminal,
        # 4. 3 Articulated 24-Bone Identity-Rest-Frame SkinnedMesh Humanoids
        build_survivor_character,
        build_rival_ash_runner,
        build_rival_iron_choir,
        # 5. 5 Distinct Socketed Weapons
        build_weapon_pistol,
        build_weapon_carbine,
        build_weapon_shotgun,
        build_weapon_dmr,
        build_weapon_rail,
        # 6. Heavy Biomechanical TriPod Kits (6 + 1 compat alias)
        build_tripod_harvester_body,
        build_tripod_stalker_body,
        build_tripod_leg_upper,
        build_tripod_leg_lower,
        build_tripod_knee_joint,
        build_tripod_foot_claw,
        build_tripod_leg_segment,
        # 7. Open-World Neighborhood Enterable Buildings & Street Landmarks (6)
        *expansion_builders,
        # 8. v4 Interstitial Architecture, Street Details & Contextual Loot Containers (18)
        *v4_builders,
    ]

    cli_args = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    if "--only-v4" in cli_args:
        selected = [
            build_survivor_character,
            build_rival_ash_runner,
            build_rival_iron_choir,
            *v4_builders,
        ]
    elif "--only-expansion" in cli_args:
        selected = expansion_builders
    elif "--only" in cli_args:
        idx = cli_args.index("--only")
        patterns = [p.strip() for p in cli_args[idx + 1].split(",") if p.strip()]
        selected = [fn for fn in builders if any(p in fn.__name__ for p in patterns)]
    else:
        selected = builders

    for fn in selected:
        fn()
    print(f"\n[ASHLINE] Built {len(selected)} AAA Blender 4.0 GLB assets cleanly!")


if __name__ == "__main__":
    main()


