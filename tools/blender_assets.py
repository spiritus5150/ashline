#!/usr/bin/env python3
"""
Headless Blender 4.0 procedural 3D asset generator for ASHLINE.
Produces 12 metric-scale, UV-unwrapped, PBR-textured .glb assets in public/assets/models/.
"""
import math
import os
import bpy
import bmesh
from mathutils import Vector, Euler

OUT_DIR = "/home/antigravity/ashline/public/assets/models"
TEX_DIR = "/home/antigravity/ashline/public/assets/textures"


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def set_bsdf(bsdf, name, val):
    if name in bsdf.inputs:
        bsdf.inputs[name].default_value = val


def make_pbr_mat(
    name: str,
    base_color=(0.18, 0.19, 0.2, 1.0),
    metallic=0.2,
    roughness=0.6,
    emission=(0.0, 0.0, 0.0, 1.0),
    emission_strength=0.0,
    tex_prefix: str | None = None,
    uv_scale: float = 1.0,
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    set_bsdf(bsdf, "Base Color", base_color)
    set_bsdf(bsdf, "Metallic", metallic)
    set_bsdf(bsdf, "Roughness", roughness)
    set_bsdf(bsdf, "Emission Color", emission)
    set_bsdf(bsdf, "Emission", emission)
    set_bsdf(bsdf, "Emission Strength", emission_strength)

    if tex_prefix:
        albedo_p = os.path.join(TEX_DIR, f"{tex_prefix}_albedo.jpg")
        rough_p = os.path.join(TEX_DIR, f"{tex_prefix}_roughness.png")
        norm_p = os.path.join(TEX_DIR, f"{tex_prefix}_normal.png")

        tex_coord = nt.nodes.new("ShaderNodeTexCoord")
        mapping = nt.nodes.new("ShaderNodeMapping")
        mapping.inputs["Scale"].default_value = (uv_scale, uv_scale, uv_scale)
        nt.links.new(tex_coord.outputs["UV"], mapping.inputs["Vector"])

        if os.path.exists(albedo_p):
            img_a = bpy.data.images.load(albedo_p, check_existing=True)
            tex_a = nt.nodes.new("ShaderNodeTexImage")
            tex_a.image = img_a
            nt.links.new(mapping.outputs["Vector"], tex_a.inputs["Vector"])
            # Tint multiplication
            mix = nt.nodes.new("ShaderNodeMix")
            mix.data_type = "RGBA"
            mix.blend_type = "MULTIPLY"
            mix.inputs["Factor"].default_value = 0.65
            mix.inputs[7].default_value = base_color
            nt.links.new(tex_a.outputs["Color"], mix.inputs[6])
            nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])

        if os.path.exists(rough_p):
            img_r = bpy.data.images.load(rough_p, check_existing=True)
            img_r.colorspace_settings.name = "Non-Color"
            tex_r = nt.nodes.new("ShaderNodeTexImage")
            tex_r.image = img_r
            nt.links.new(mapping.outputs["Vector"], tex_r.inputs["Vector"])
            nt.links.new(tex_r.outputs["Color"], bsdf.inputs["Roughness"])

        if os.path.exists(norm_p):
            img_n = bpy.data.images.load(norm_p, check_existing=True)
            img_n.colorspace_settings.name = "Non-Color"
            tex_n = nt.nodes.new("ShaderNodeTexImage")
            tex_n.image = img_n
            nt.links.new(mapping.outputs["Vector"], tex_n.inputs["Vector"])
            nmap = nt.nodes.new("ShaderNodeNormalMap")
            nmap.inputs["Strength"].default_value = 0.85
            nt.links.new(tex_n.outputs["Color"], nmap.inputs["Color"])
            nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def finalize_mesh_uv_and_smooth(obj, smooth=True, angle_limit=66.0):
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    if smooth:
        for p in obj.data.polygons:
            p.use_smooth = True
    # Box/Smart UV projection in bmesh
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    uv_layer = bm.loops.layers.uv.verify()
    for face in bm.faces:
        n = face.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in face.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                loop[uv_layer].uv = (co.x * 0.25 + 0.5, co.y * 0.25 + 0.5)
            elif ax >= ay:
                loop[uv_layer].uv = (co.y * 0.25 + 0.5, co.z * 0.25 + 0.5)
            else:
                loop[uv_layer].uv = (co.x * 0.25 + 0.5, co.z * 0.25 + 0.5)
    bm.to_mesh(obj.data)
    bm.free()
    obj.select_set(False)


def new_mesh_obj(name: str, bm: bmesh.types.BMesh, mat=None, location=(0, 0, 0), smooth=True):
    mesh = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = location
    if mat:
        obj.data.materials.append(mat)
    finalize_mesh_uv_and_smooth(obj, smooth=smooth)
    return obj


def export_glb(filename: str):
    path = os.path.join(OUT_DIR, filename)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_materials="EXPORT",
    )
    size_kb = os.path.getsize(path) / 1024.0
    print(f"[GLB] Exported {filename} ({size_kb:.1f} KB)")


def add_cylinder_bm(bm, r1, r2, depth, segs=16, loc=(0, 0, 0), rot=(0, 0, 0)):
    mat = Euler(rot, "XYZ").to_matrix().to_4x4()
    mat.translation = Vector(loc)
    bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=depth, matrix=mat
    )


def add_box_bm(bm, size=(1, 1, 1), loc=(0, 0, 0), rot=(0, 0, 0), bevel=0.0):
    mat = Euler(rot, "XYZ").to_matrix().to_4x4()
    mat.translation = Vector(loc)
    ret = bmesh.ops.create_cube(bm, size=1.0)
    verts = ret["verts"]
    for v in verts:
        v.co.x *= size[0]
        v.co.y *= size[1]
        v.co.z *= size[2]
        v.co = mat @ v.co
    if bevel > 0.0:
        edges = list({e for v in verts for e in v.link_edges})
        bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=2, affect="EDGES")


def add_sphere_bm(bm, radius=1.0, scale=(1, 1, 1), loc=(0, 0, 0), rot=(0, 0, 0), segs=20, rings=12):
    mat = Euler(rot, "XYZ").to_matrix().to_4x4()
    mat.translation = Vector(loc)
    ret = bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=radius)
    for v in ret["verts"]:
        v.co.x *= scale[0]
        v.co.y *= scale[1]
        v.co.z *= scale[2]
        v.co = mat @ v.co


# ==============================================================================
# 1. TRIPOD HARVESTER BODY (~11m wide, ~8m tall, forward = -Y -> glTF +Z)
# ==============================================================================
def build_tripod_harvester_body():
    clear_scene()
    m_carapace = make_pbr_mat(
        "mat_carapace", (0.24, 0.25, 0.28, 1), metallic=0.82, roughness=0.35, tex_prefix="carapace", uv_scale=1.6
    )
    m_dark_alloy = make_pbr_mat("mat_dark_alloy", (0.07, 0.08, 0.09, 1), metallic=0.88, roughness=0.4)
    m_eye = make_pbr_mat(
        "mat_eye_glow",
        (1.0, 0.45, 0.1, 1),
        metallic=0.1,
        roughness=0.15,
        emission=(1.0, 0.42, 0.08, 1),
        emission_strength=6.5,
    )
    m_vent = make_pbr_mat(
        "mat_vent_glow",
        (0.25, 0.78, 0.95, 1),
        metallic=0.2,
        roughness=0.2,
        emission=(0.2, 0.75, 1.0, 1),
        emission_strength=4.5,
    )

    # Main layered carapace hood
    bm = bmesh.new()
    add_sphere_bm(bm, radius=4.8, scale=(1.22, 1.45, 0.62), loc=(0, 0.2, 1.3))
    # Sculpt brow forward (-Y) and dorsal spine sweep (+Y)
    for v in bm.verts:
        if v.co.y < -2.0:
            v.co.z -= (abs(v.co.y) - 2.0) * 0.28
            v.co.x *= 0.88
        if v.co.y > 1.5:
            v.co.z += (v.co.y - 1.5) * 0.22
            v.co.x *= 0.72
        # Flared manta side wings
        if abs(v.co.x) > 3.2:
            v.co.z -= (abs(v.co.x) - 3.2) * 0.42
    # Layered armor ribs
    for i in range(4):
        z_off = 2.4 - i * 0.45
        y_off = -1.6 + i * 1.55
        add_box_bm(bm, size=(6.4 - i * 0.9, 1.8, 0.55), loc=(0, y_off, z_off), rot=(0.24, 0, 0), bevel=0.12)
    # Lower mechanical belly cowling & mandible cheek armor
    add_cylinder_bm(bm, 3.2, 1.8, 2.8, segs=12, loc=(0, 0.0, -0.7))
    add_box_bm(bm, size=(1.1, 3.4, 2.2), loc=(-2.3, -2.6, 0.0), rot=(-0.25, 0.12, -0.22), bevel=0.1)
    add_box_bm(bm, size=(1.1, 3.4, 2.2), loc=(2.3, -2.6, 0.0), rot=(-0.25, -0.12, 0.22), bevel=0.1)
    # Dorsal sensor spines
    for sx in (-1.2, 0.0, 1.2):
        add_cylinder_bm(bm, 0.22, 0.04, 2.8, segs=8, loc=(sx, 2.6, 3.4), rot=(-0.55, 0, 0))
    new_mesh_obj("Harvester_Carapace", bm, m_carapace)

    # Dark mechanical chassis & 3 hip socket housings (at 120 deg)
    bm_m = bmesh.new()
    add_cylinder_bm(bm_m, 2.5, 2.2, 2.0, segs=18, loc=(0, 0, -0.9))
    for i in range(3):
        ang = math.radians(i * 120 + 90)
        hx = math.cos(ang) * 3.1
        hy = math.sin(ang) * 3.1
        add_sphere_bm(bm_m, radius=1.05, scale=(1, 1, 0.9), loc=(hx, hy, -1.1), segs=14, rings=10)
        add_cylinder_bm(bm_m, 0.72, 0.72, 1.4, segs=12, loc=(hx * 0.75, hy * 0.75, -0.7), rot=(math.pi / 2, 0, ang + math.pi / 2))
    # Eye bezel housing
    add_cylinder_bm(bm_m, 1.55, 1.35, 1.3, segs=24, loc=(0, -4.6, 0.35), rot=(math.pi / 2, 0, 0))
    # Twin side optics bezels
    add_cylinder_bm(bm_m, 0.62, 0.5, 0.9, segs=16, loc=(-2.05, -4.1, 0.8), rot=(math.pi / 2, 0, 0.22))
    add_cylinder_bm(bm_m, 0.62, 0.5, 0.9, segs=16, loc=(2.05, -4.1, 0.8), rot=(math.pi / 2, 0, -0.22))
    new_mesh_obj("Harvester_Frame", bm_m, m_dark_alloy)

    # Central glowing Eye_Core (targetable critical weak point!)
    bm_e = bmesh.new()
    add_sphere_bm(bm_e, radius=1.12, scale=(1.0, 0.55, 1.0), loc=(0, -5.05, 0.35), segs=22, rings=14)
    add_sphere_bm(bm_e, radius=0.4, scale=(1.0, 0.6, 1.0), loc=(-2.12, -4.45, 0.8), segs=14, rings=10)
    add_sphere_bm(bm_e, radius=0.4, scale=(1.0, 0.6, 1.0), loc=(2.12, -4.45, 0.8), segs=14, rings=10)
    new_mesh_obj("Eye_Core", bm_e, m_eye)

    # Underside Heat-Ray Emitter barrel
    bm_h = bmesh.new()
    add_cylinder_bm(bm_h, 0.55, 0.34, 2.2, segs=16, loc=(0, -3.2, -1.65), rot=(math.radians(72), 0, 0))
    add_sphere_bm(bm_h, radius=0.42, loc=(0, -4.25, -1.98), segs=14, rings=10)
    new_mesh_obj("HeatRay_Emitter", bm_h, m_dark_alloy)

    # Dorsal & Rear Exposed Cooling Vents (3x critical weak point!)
    bm_v = bmesh.new()
    add_box_bm(bm_v, size=(1.5, 1.8, 0.7), loc=(-1.3, 3.2, 1.9), rot=(-0.3, 0, 0), bevel=0.06)
    add_box_bm(bm_v, size=(1.5, 1.8, 0.7), loc=(1.3, 3.2, 1.9), rot=(-0.3, 0, 0), bevel=0.06)
    new_mesh_obj("Vent_Core", bm_v, m_vent)

    export_glb("tripod_harvester_body.glb")


# ==============================================================================
# 2. TRIPOD LEG SEGMENT (unit length 0 -> -1 along glTF Y == Blender Z)
# ==============================================================================
def build_tripod_leg_segment():
    clear_scene()
    m_carapace = make_pbr_mat(
        "mat_carapace", (0.22, 0.23, 0.26, 1), metallic=0.82, roughness=0.35, tex_prefix="carapace", uv_scale=2.0
    )
    m_hydraulic = make_pbr_mat("mat_hydraulic", (0.45, 0.47, 0.5, 1), metallic=0.95, roughness=0.22)

    bm = bmesh.new()
    # Main tapered biomechanical strut from z=0 to z=-1
    add_cylinder_bm(bm, 0.08, 0.14, 1.0, segs=12, loc=(0, 0, -0.5))
    # Armored outer rib shield
    add_box_bm(bm, size=(0.24, 0.18, 0.72), loc=(0, -0.06, -0.48), bevel=0.03)
    # Knee/ankle collar cuffs
    add_sphere_bm(bm, radius=0.16, scale=(1, 1, 0.8), loc=(0, 0, -0.04), segs=12, rings=8)
    add_sphere_bm(bm, radius=0.12, scale=(1, 1, 0.8), loc=(0, 0, -0.96), segs=12, rings=8)
    new_mesh_obj("Leg_Armor", bm, m_carapace)

    bm_h = bmesh.new()
    # Dual shiny hydraulic piston rods running alongside strut
    add_cylinder_bm(bm_h, 0.032, 0.032, 0.88, segs=10, loc=(-0.09, 0.09, -0.5))
    add_cylinder_bm(bm_h, 0.032, 0.032, 0.88, segs=10, loc=(0.09, 0.09, -0.5))
    new_mesh_obj("Leg_Pistons", bm_h, m_hydraulic)

    export_glb("tripod_leg_segment.glb")


# ==============================================================================
# 3. TRIPOD STALKER-PROBE BODY (Agile 7m recon hunter chassis)
# ==============================================================================
def build_tripod_stalker_body():
    clear_scene()
    m_carapace = make_pbr_mat(
        "mat_carapace", (0.2, 0.22, 0.24, 1), metallic=0.84, roughness=0.32, tex_prefix="carapace", uv_scale=2.2
    )
    m_dark = make_pbr_mat("mat_dark", (0.06, 0.07, 0.08, 1), metallic=0.9, roughness=0.38)
    m_eye = make_pbr_mat(
        "mat_stalker_eye",
        (1.0, 0.18, 0.08, 1),
        metallic=0.1,
        roughness=0.12,
        emission=(1.0, 0.14, 0.05, 1),
        emission_strength=7.0,
    )
    m_core = make_pbr_mat(
        "mat_stalker_core",
        (1.0, 0.55, 0.1, 1),
        metallic=0.2,
        roughness=0.2,
        emission=(1.0, 0.5, 0.08, 1),
        emission_strength=4.5,
    )

    bm = bmesh.new()
    # Sleek angular predator carapace
    add_sphere_bm(bm, radius=1.25, scale=(1.05, 1.55, 0.58), loc=(0, 0.1, 0.2))
    add_box_bm(bm, size=(2.2, 1.6, 0.42), loc=(0, -0.35, 0.55), rot=(0.25, 0, 0), bevel=0.08)
    # Forward mandible prongs
    add_box_bm(bm, size=(0.35, 1.4, 0.45), loc=(-0.7, -1.35, -0.1), rot=(-0.2, 0, -0.15), bevel=0.05)
    add_box_bm(bm, size=(0.35, 1.4, 0.45), loc=(0.7, -1.35, -0.1), rot=(-0.2, 0, 0.15), bevel=0.05)
    # Twin radio/sensor antennae sweeping back
    add_cylinder_bm(bm, 0.06, 0.015, 2.1, segs=8, loc=(-0.45, 1.55, 1.1), rot=(-0.72, 0, 0.12))
    add_cylinder_bm(bm, 0.06, 0.015, 2.1, segs=8, loc=(0.45, 1.55, 1.1), rot=(-0.72, 0, -0.12))
    new_mesh_obj("Stalker_Carapace", bm, m_carapace)

    bm_d = bmesh.new()
    add_cylinder_bm(bm_d, 0.72, 0.55, 0.75, segs=12, loc=(0, 0, -0.35))
    add_cylinder_bm(bm_d, 0.48, 0.44, 0.55, segs=16, loc=(0, -1.45, 0.08), rot=(math.pi / 2, 0, 0))
    new_mesh_obj("Stalker_Frame", bm_d, m_dark)

    bm_e = bmesh.new()
    add_sphere_bm(bm_e, radius=0.38, scale=(1.0, 0.6, 1.0), loc=(0, -1.68, 0.08), segs=16, rings=10)
    new_mesh_obj("Eye_Core", bm_e, m_eye)

    bm_c = bmesh.new()
    add_cylinder_bm(bm_c, 0.34, 0.34, 0.9, segs=12, loc=(0, 1.55, 0.2), rot=(0, math.pi / 2, 0))
    new_mesh_obj("WeakPoint_Core", bm_c, m_core)

    export_glb("tripod_stalker_body.glb")


# ==============================================================================
# 4. SURVIVOR CHARACTER (~1.8m, articulated origins at shoulder/hip/neck)
# ==============================================================================
def build_survivor_character():
    clear_scene()
    m_coat = make_pbr_mat("mat_survivor_coat", (0.16, 0.18, 0.15, 1), metallic=0.05, roughness=0.88)
    m_gear = make_pbr_mat("mat_survivor_gear", (0.1, 0.11, 0.11, 1), metallic=0.35, roughness=0.68)
    m_visor = make_pbr_mat(
        "mat_survivor_visor",
        (0.12, 0.18, 0.22, 1),
        metallic=0.9,
        roughness=0.12,
        emission=(0.25, 0.65, 0.78, 1),
        emission_strength=1.2,
    )

    # Torso (origin at pelvis/center z=1.05)
    bm_t = bmesh.new()
    add_box_bm(bm_t, size=(0.46, 0.28, 0.62), loc=(0, 0, 0.18), bevel=0.06)
    # Coat skirt flair
    add_cylinder_bm(bm_t, 0.28, 0.22, 0.36, segs=12, loc=(0, 0, -0.18))
    # Chest rig pouches
    add_box_bm(bm_t, size=(0.38, 0.08, 0.22), loc=(0, -0.16, 0.14), bevel=0.02)
    new_mesh_obj("Torso", bm_t, m_coat, location=(0, 0, 1.05))

    # Head + Hood + Respirator Visor (origin at neck z=1.48)
    bm_h = bmesh.new()
    add_sphere_bm(bm_h, radius=0.145, scale=(0.95, 1.1, 1.05), loc=(0, 0.02, 0.12), segs=16, rings=10)
    add_box_bm(bm_h, size=(0.18, 0.12, 0.09), loc=(0, -0.11, 0.13), bevel=0.02)
    new_mesh_obj("Head", bm_h, m_gear, location=(0, 0, 1.48))

    bm_v = bmesh.new()
    add_box_bm(bm_v, size=(0.15, 0.04, 0.065), loc=(0, -0.16, 0.15), bevel=0.01)
    new_mesh_obj("Visor", bm_v, m_visor, location=(0, 0, 1.48))

    # Backpack + Radio Antenna (origin at upper back)
    bm_bp = bmesh.new()
    add_box_bm(bm_bp, size=(0.34, 0.2, 0.44), loc=(0, 0.22, 0.15), bevel=0.04)
    add_cylinder_bm(bm_bp, 0.012, 0.005, 0.42, segs=6, loc=(0.13, 0.25, 0.48))
    new_mesh_obj("Backpack", bm_bp, m_gear, location=(0, 0, 1.08))

    # Left & Right Arms (origin at shoulder z=1.35)
    for side, sx in (("L", -0.3), ("R", 0.3)):
        bm_a = bmesh.new()
        add_cylinder_bm(bm_a, 0.072, 0.055, 0.56, segs=10, loc=(0, 0, -0.26))
        add_sphere_bm(bm_a, radius=0.08, loc=(0, 0, -0.02), segs=10, rings=6)
        new_mesh_obj(f"Arm_{side}", bm_a, m_coat, location=(sx, 0, 1.35))

    # Left & Right Legs (origin at hip z=0.84)
    for side, sx in (("L", -0.12), ("R", 0.12)):
        bm_l = bmesh.new()
        add_cylinder_bm(bm_l, 0.09, 0.068, 0.72, segs=10, loc=(0, 0, -0.38))
        # Tactical boot
        add_box_bm(bm_l, size=(0.11, 0.24, 0.12), loc=(0, -0.04, -0.78), bevel=0.02)
        new_mesh_obj(f"Leg_{side}", bm_l, m_gear, location=(sx, 0, 0.84))

    export_glb("survivor_character.glb")


# ==============================================================================
# 5. WEAPON CARBINE (~0.85m, barrel pointing toward -Y -> glTF +Z)
# ==============================================================================
def build_weapon_carbine():
    clear_scene()
    m_gun = make_pbr_mat("mat_gun_steel", (0.14, 0.15, 0.16, 1), metallic=0.88, roughness=0.32)
    m_poly = make_pbr_mat("mat_gun_poly", (0.07, 0.07, 0.08, 1), metallic=0.15, roughness=0.72)
    m_optic = make_pbr_mat("mat_gun_optic", (0.9, 0.25, 0.1, 1), emission=(1, 0.25, 0.1, 1), emission_strength=3.0)

    bm = bmesh.new()
    # Receiver + handguard + barrel
    add_box_bm(bm, size=(0.055, 0.34, 0.1), loc=(0, 0.0, 0.02), bevel=0.008)
    add_box_bm(bm, size=(0.048, 0.28, 0.07), loc=(0, -0.3, 0.03), bevel=0.006)
    add_cylinder_bm(bm, 0.016, 0.014, 0.34, segs=10, loc=(0, -0.52, 0.035), rot=(math.pi / 2, 0, 0))
    # Holo sight housing
    add_box_bm(bm, size=(0.045, 0.08, 0.055), loc=(0, -0.02, 0.095), bevel=0.005)
    new_mesh_obj("Carbine_Metal", bm, m_gun)

    bm_p = bmesh.new()
    # Stock, grip, magazine
    add_box_bm(bm_p, size=(0.046, 0.24, 0.11), loc=(0, 0.27, 0.0), bevel=0.008)
    add_box_bm(bm_p, size=(0.04, 0.055, 0.13), loc=(0, 0.1, -0.09), rot=(0.28, 0, 0), bevel=0.006)
    add_box_bm(bm_p, size=(0.035, 0.075, 0.21), loc=(0, -0.09, -0.12), rot=(-0.2, 0, 0), bevel=0.005)
    new_mesh_obj("Carbine_Polymer", bm_p, m_poly)

    bm_o = bmesh.new()
    add_box_bm(bm_o, size=(0.015, 0.01, 0.015), loc=(0, -0.02, 0.095))
    new_mesh_obj("Carbine_Optic", bm_o, m_optic)

    export_glb("weapon_carbine.glb")


# ==============================================================================
# 6. WEAPON XR-9 RAIL LANCE (~1.15m)
# ==============================================================================
def build_weapon_rail():
    clear_scene()
    m_rail = make_pbr_mat("mat_rail_body", (0.2, 0.22, 0.26, 1), metallic=0.92, roughness=0.25)
    m_coil = make_pbr_mat(
        "mat_rail_coil",
        (0.2, 0.85, 1.0, 1),
        metallic=0.2,
        roughness=0.15,
        emission=(0.15, 0.82, 1.0, 1),
        emission_strength=5.5,
    )

    bm = bmesh.new()
    add_box_bm(bm, size=(0.075, 0.48, 0.13), loc=(0, 0.08, 0.02), bevel=0.01)
    # Twin parallel magnetic rails forward (-Y)
    add_box_bm(bm, size=(0.022, 0.62, 0.038), loc=(-0.024, -0.44, 0.055), bevel=0.004)
    add_box_bm(bm, size=(0.022, 0.62, 0.038), loc=(0.024, -0.44, -0.005), bevel=0.004)
    # Heavy optic scope
    add_cylinder_bm(bm, 0.028, 0.026, 0.26, segs=12, loc=(0, 0.0, 0.13), rot=(math.pi / 2, 0, 0))
    new_mesh_obj("Rail_Chassis", bm, m_rail)

    bm_c = bmesh.new()
    for ry in (-0.24, -0.38, -0.52, -0.66):
        add_box_bm(bm_c, size=(0.056, 0.032, 0.068), loc=(0, ry, 0.025), bevel=0.004)
    new_mesh_obj("Rail_Coils", bm_c, m_coil)

    export_glb("weapon_rail.glb")


# ==============================================================================
# 7. RUINED CAR (~4.4m x 1.9m x 1.45m, crouch cover)
# ==============================================================================
def build_ruined_car():
    clear_scene()
    m_rust = make_pbr_mat(
        "mat_car_rust", (0.58, 0.52, 0.48, 1), metallic=0.65, roughness=0.72, tex_prefix="rusted_metal", uv_scale=1.5
    )
    m_tire = make_pbr_mat("mat_car_tire", (0.04, 0.04, 0.045, 1), metallic=0.05, roughness=0.92)

    bm = bmesh.new()
    # Lower chassis body
    add_box_bm(bm, size=(1.86, 4.35, 0.68), loc=(0, 0, 0.56), bevel=0.08)
    # Crumpled slightly skewed hood
    add_box_bm(bm, size=(1.76, 1.35, 0.14), loc=(0, -1.45, 0.91), rot=(0.07, 0.04, 0), bevel=0.03)
    # Roof & hollow window pillars (4 corner pillars + 2 mid pillars)
    add_box_bm(bm, size=(1.54, 1.85, 0.1), loc=(0, 0.2, 1.4), bevel=0.03)
    for px in (-0.72, 0.72):
        add_box_bm(bm, size=(0.11, 0.12, 0.55), loc=(px, -0.66, 1.15), rot=(-0.38, 0, 0), bevel=0.015)
        add_box_bm(bm, size=(0.11, 0.12, 0.52), loc=(px, 0.2, 1.15), bevel=0.015)
        add_box_bm(bm, size=(0.11, 0.15, 0.55), loc=(px, 1.05, 1.15), rot=(0.34, 0, 0), bevel=0.015)
    # Bumpers
    add_box_bm(bm, size=(1.9, 0.22, 0.22), loc=(0, -2.18, 0.34), rot=(0, 0.04, 0.02), bevel=0.03)
    add_box_bm(bm, size=(1.9, 0.22, 0.22), loc=(0, 2.18, 0.34), bevel=0.03)
    new_mesh_obj("Car_Body", bm, m_rust)

    bm_w = bmesh.new()
    for wx in (-0.88, 0.88):
        for wy in (-1.35, 1.35):
            add_cylinder_bm(bm_w, 0.34, 0.34, 0.24, segs=16, loc=(wx, wy, 0.34), rot=(0, math.pi / 2, 0))
    new_mesh_obj("Car_Wheels", bm_w, m_tire)

    export_glb("ruined_car.glb")


# ==============================================================================
# 8. CONCRETE BARRICADE (~3.2m x 0.8m x 1.15m)
# ==============================================================================
def build_concrete_barricade():
    clear_scene()
    m_conc = make_pbr_mat(
        "mat_concrete", (0.72, 0.72, 0.7, 1), metallic=0.04, roughness=0.88, tex_prefix="concrete", uv_scale=1.2
    )
    m_rebar = make_pbr_mat("mat_rebar", (0.28, 0.18, 0.14, 1), metallic=0.8, roughness=0.6)

    bm = bmesh.new()
    # Jersey barrier profile (wider base, tapered wall)
    add_box_bm(bm, size=(3.2, 0.78, 0.32), loc=(0, 0, 0.16), bevel=0.03)
    add_box_bm(bm, size=(3.15, 0.44, 0.55), loc=(0, 0, 0.55), bevel=0.03)
    add_box_bm(bm, size=(3.1, 0.28, 0.36), loc=(0, 0, 0.96), bevel=0.03)
    # Battle-chipped concrete block on side
    add_box_bm(bm, size=(0.75, 0.45, 0.35), loc=(1.1, 0.35, 0.18), rot=(0, 0, 0.3), bevel=0.04)
    new_mesh_obj("Barricade_Concrete", bm, m_conc)

    bm_r = bmesh.new()
    for rx in (-0.8, -0.35, 0.45, 1.05):
        add_cylinder_bm(bm_r, 0.02, 0.02, 0.45, segs=6, loc=(rx, 0.04, 1.25), rot=(0.22, 0.15 * rx, 0))
    new_mesh_obj("Barricade_Rebar", bm_r, m_rebar)

    export_glb("concrete_barricade.glb")


# ==============================================================================
# 9. RUINED BUILDING (~12m x 10m x 18m brutalist urban shell)
# ==============================================================================
def build_ruined_building():
    clear_scene()
    m_conc = make_pbr_mat(
        "mat_concrete_wall", (0.64, 0.63, 0.62, 1), metallic=0.04, roughness=0.9, tex_prefix="concrete", uv_scale=0.35
    )
    m_dark_int = make_pbr_mat("mat_interior_soot", (0.05, 0.05, 0.055, 1), metallic=0.05, roughness=0.96)

    bm = bmesh.new()
    # Solid dark structural core (blocks bullets/LOS cleanly)
    add_box_bm(bm, size=(11.2, 9.2, 16.5), loc=(0, 0, 8.25))
    new_mesh_obj("Building_InteriorCore", bm, m_dark_int, smooth=False)

    bm_ext = bmesh.new()
    # Structural corner & mid concrete columns
    for sx in (-5.6, -2.0, 2.0, 5.6):
        for sy in (-4.6, 4.6):
            add_box_bm(bm_ext, size=(0.95, 0.95, 17.6), loc=(sx, sy, 8.8), bevel=0.05)
    for sy in (-4.6, 0.0, 4.6):
        for sx in (-5.6, 5.6):
            add_box_bm(bm_ext, size=(0.95, 0.95, 17.6), loc=(sx, sy, 8.8), bevel=0.05)
    # Floor slabs / window ledges every 3.8m
    for fz in (3.8, 7.6, 11.4, 15.2, 17.2):
        add_box_bm(bm_ext, size=(12.1, 10.1, 0.72), loc=(0, 0, fz), bevel=0.05)
    # Jagged shattered parapet & rooftop HVAC machinery
    add_box_bm(bm_ext, size=(4.5, 1.0, 1.8), loc=(-3.2, -4.4, 18.0), rot=(0, 0.06, 0), bevel=0.05)
    add_box_bm(bm_ext, size=(3.8, 1.0, 1.2), loc=(3.6, 4.4, 17.7), rot=(0, -0.08, 0), bevel=0.05)
    add_box_bm(bm_ext, size=(2.8, 2.2, 1.6), loc=(2.0, -1.0, 18.1), bevel=0.06)
    # Ground rubble skirt
    add_box_bm(bm_ext, size=(12.6, 10.6, 0.9), loc=(0, 0, 0.45), bevel=0.08)
    new_mesh_obj("Building_Facade", bm_ext, m_conc, smooth=False)

    export_glb("ruined_building.glb")


# ==============================================================================
# 10. EXTRACTION HATCH (~3.8m industrial metro blast hatch)
# ==============================================================================
def build_extraction_hatch():
    clear_scene()
    m_steel = make_pbr_mat(
        "mat_hatch_steel", (0.55, 0.58, 0.62, 1), metallic=0.82, roughness=0.52, tex_prefix="rusted_metal", uv_scale=1.2
    )
    m_hazard = make_pbr_mat("mat_hazard", (0.68, 0.45, 0.1, 1), metallic=0.3, roughness=0.65)
    m_beacon = make_pbr_mat(
        "mat_beacon",
        (0.25, 0.95, 0.55, 1),
        emission=(0.2, 1.0, 0.55, 1),
        emission_strength=6.0,
    )

    bm = bmesh.new()
    add_cylinder_bm(bm, 2.1, 1.9, 0.34, segs=8, loc=(0, 0, 0.17))
    add_cylinder_bm(bm, 1.45, 1.45, 0.16, segs=8, loc=(0, 0, 0.38))
    # Beacon mast
    add_cylinder_bm(bm, 0.08, 0.06, 2.4, segs=8, loc=(1.55, -1.1, 1.2))
    new_mesh_obj("Hatch_Base", bm, m_steel)

    bm_hz = bmesh.new()
    for ang in (0, math.pi / 2, math.pi, 3 * math.pi / 2):
        add_box_bm(bm_hz, size=(1.5, 0.28, 0.06), loc=(math.cos(ang) * 1.72, math.sin(ang) * 1.72, 0.36), rot=(0, 0, ang + math.pi / 2))
    new_mesh_obj("Hatch_Hazard", bm_hz, m_hazard)

    # Rotating Valve Wheel (origin at center z=0.55)
    bm_v = bmesh.new()
    add_cylinder_bm(bm_v, 0.42, 0.42, 0.07, segs=14, loc=(0, 0, 0))
    add_box_bm(bm_v, size=(0.82, 0.07, 0.07), loc=(0, 0, 0))
    add_box_bm(bm_v, size=(0.07, 0.82, 0.07), loc=(0, 0, 0))
    new_mesh_obj("Valve_Wheel", bm_v, m_hazard, location=(0, 0, 0.55))

    bm_b = bmesh.new()
    add_sphere_bm(bm_b, radius=0.18, loc=(1.55, -1.1, 2.45), segs=12, rings=8)
    new_mesh_obj("Beacon_Light", bm_b, m_beacon)

    export_glb("extraction_hatch.glb")


# ==============================================================================
# 11. LOOT CRATE (~1.1m x 0.65m x 0.5m tactical case)
# ==============================================================================
def build_loot_crate():
    clear_scene()
    m_case = make_pbr_mat(
        "mat_crate", (0.28, 0.34, 0.27, 1), metallic=0.35, roughness=0.58, tex_prefix="rusted_metal", uv_scale=2.0
    )
    m_led = make_pbr_mat(
        "mat_crate_led", (1.0, 0.72, 0.2, 1), emission=(1.0, 0.68, 0.15, 1), emission_strength=4.5
    )

    bm = bmesh.new()
    add_box_bm(bm, size=(1.1, 0.64, 0.44), loc=(0, 0, 0.22), bevel=0.03)
    add_box_bm(bm, size=(1.14, 0.68, 0.1), loc=(0, 0, 0.44), bevel=0.02)
    # Reinforced ribs
    for rx in (-0.38, 0.0, 0.38):
        add_box_bm(bm, size=(0.09, 0.7, 0.52), loc=(rx, 0, 0.26), bevel=0.015)
    new_mesh_obj("Crate_Body", bm, m_case)

    bm_l = bmesh.new()
    add_box_bm(bm_l, size=(0.14, 0.04, 0.04), loc=(0, -0.35, 0.38))
    new_mesh_obj("Crate_LED", bm_l, m_led)

    export_glb("loot_crate.glb")


# ==============================================================================
# 12. ALIEN RESONANCE SPIRE (~22m jagged obsidian monolith)
# ==============================================================================
def build_alien_spire():
    clear_scene()
    m_carapace = make_pbr_mat(
        "mat_spire_rock", (0.14, 0.15, 0.18, 1), metallic=0.78, roughness=0.28, tex_prefix="carapace", uv_scale=0.6
    )
    m_vein = make_pbr_mat(
        "mat_spire_vein",
        (1.0, 0.16, 0.08, 1),
        emission=(1.0, 0.12, 0.05, 1),
        emission_strength=6.5,
    )

    bm = bmesh.new()
    # Main jagged twisted monolith shaft
    add_cylinder_bm(bm, 3.1, 0.25, 22.0, segs=7, loc=(0, 0, 11.0))
    # Surrounding angled obsidian shards
    for i in range(6):
        ang = i * (math.pi * 2 / 6)
        sx = math.cos(ang) * 2.4
        sy = math.sin(ang) * 2.4
        add_cylinder_bm(bm, 1.15, 0.12, 7.5 + (i % 3) * 2.2, segs=5, loc=(sx, sy, 3.2), rot=(0.22 * math.sin(ang), -0.22 * math.cos(ang), ang))
    new_mesh_obj("Spire_Shell", bm, m_carapace, smooth=False)

    bm_v = bmesh.new()
    add_cylinder_bm(bm_v, 1.5, 0.18, 19.5, segs=6, loc=(0, 0, 10.2))
    # Pulsing helical energy rings
    for hz in (3.0, 6.5, 10.5, 14.5):
        r = max(0.5, 2.3 - hz * 0.1)
        add_cylinder_bm(bm_v, r, r * 0.92, 0.35, segs=7, loc=(0, 0, hz), rot=(0.15, -0.1, hz))
    new_mesh_obj("Spire_Core", bm_v, m_vein)

    export_glb("alien_spire.glb")


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    build_tripod_harvester_body()
    build_tripod_leg_segment()
    build_tripod_stalker_body()
    build_survivor_character()
    build_weapon_carbine()
    build_weapon_rail()
    build_ruined_car()
    build_concrete_barricade()
    build_ruined_building()
    build_extraction_hatch()
    build_loot_crate()
    build_alien_spire()
    print("All 12 Blender GLB assets built cleanly!")


if __name__ == "__main__":
    main()
