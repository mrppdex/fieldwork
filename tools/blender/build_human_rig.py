"""
Build clean, studio-materialized, normalized Mixamo humanoid GLB (assets/human_rig.glb)
from tools/blender/assets/Xbot_source.glb using headless Blender 5.3.0.
"""
import math
import os
import bpy
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, '..', '..'))
SRC_GLB = os.path.join(SCRIPT_DIR, 'assets', 'Xbot_source.glb')
OUT_GLB = os.path.join(REPO_ROOT, 'assets', 'human_rig.glb')
OUT_PNG = os.path.join(SCRIPT_DIR, 'renders', 'human_rig_tpose.png')


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=SRC_GLB)

    for act in list(bpy.data.actions):
        bpy.data.actions.remove(act)

    arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    arm.name = 'HumanRig'
    arm.animation_data_clear()
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode='POSE')
    for pb in arm.pose.bones:
        pb.location = (0, 0, 0)
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.rotation_euler = (0, 0, 0)
        pb.scale = (1, 1, 1)
    bpy.ops.object.mode_set(mode='OBJECT')

    # Remove stray helper meshes not parented to the armature (e.g. Icosphere)
    for o in list(bpy.data.objects):
        if o.type == 'MESH' and o.parent != arm:
            bpy.data.objects.remove(o, do_unlink=True)

    meshes = [o for o in bpy.data.objects if o.type == 'MESH' and o.parent == arm]

    def world_z_bounds():
        dg = bpy.context.evaluated_depsgraph_get()
        zs = []
        for o in meshes:
            ev = o.evaluated_get(dg)
            me = ev.to_mesh()
            mw = ev.matrix_world
            for v in me.vertices:
                zs.append((mw @ v.co).z)
            ev.to_mesh_clear()
        return min(zs), max(zs)

    bpy.context.view_layer.update()
    min_z, max_z = world_z_bounds()
    height = max_z - min_z
    s = 1.70 / height if height > 0 else 1.0
    arm.scale = (arm.scale.x * s, arm.scale.y * s, arm.scale.z * s)
    bpy.context.view_layer.update()

    min_z2, max_z2 = world_z_bounds()
    arm.location.z -= min_z2
    bpy.context.view_layer.update()

    # Ensure character faces -Y (toes at negative Y)
    toe = arm.pose.bones.get('mixamorig:LeftToeBase') or arm.pose.bones.get('mixamorigLeftToeBase')
    toe_y = (arm.matrix_world @ toe.head).y if toe else 0.0
    if toe_y > 0:
        arm.rotation_euler.z = math.pi
        bpy.context.view_layer.update()

    # Apply object transforms cleanly
    bpy.ops.object.select_all(action='DESELECT')
    arm.select_set(True)
    for m in meshes:
        m.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.context.view_layer.update()
    min_z3, max_z3 = world_z_bounds()
    print(f"Final world Z bounds: [{min_z3:.3f}, {max_z3:.3f}] (height={max_z3 - min_z3:.3f}m)")

    def make_mat(name, rgba, rough=0.55, metal=0.04):
        mat = bpy.data.materials.new(name=name)
        mat.use_nodes = True
        bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
        bsdf.inputs['Base Color'].default_value = rgba
        bsdf.inputs['Roughness'].default_value = rough
        bsdf.inputs['Metallic'].default_value = metal
        return mat

    mat_body = make_mat('FW_Human_Body', (0.14, 0.27, 0.22, 1.0), 0.58, 0.04)
    mat_joints = make_mat('FW_Human_Joints', (0.36, 0.52, 0.44, 1.0), 0.45, 0.08)

    for m in meshes:
        m.data.materials.clear()
        m.data.materials.append(mat_joints if 'Joints' in m.name else mat_body)

    # Print rest bone world positions for solver calibration
    for pb in arm.pose.bones:
        if any(k in pb.name for k in ('Hips', 'Spine', 'Neck', 'Head', 'Shoulder', 'Arm', 'Hand', 'Leg', 'Foot', 'Toe')):
            h = arm.matrix_world @ pb.head
            t = arm.matrix_world @ pb.tail
            print(f"{pb.name}: head=({h.x:.3f},{h.y:.3f},{h.z:.3f}) tail=({t.x:.3f},{t.y:.3f},{t.z:.3f})")

    os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format='GLB',
        use_selection=True,
        export_animations=False,
        export_skins=True,
        export_materials='EXPORT',
    )
    print(f"Exported {OUT_GLB} ({os.path.getsize(OUT_GLB)} bytes)")

    # Quick studio render for visual verification
    os.makedirs(os.path.dirname(OUT_PNG), exist_ok=True)
    cam_data = bpy.data.cameras.new('InspectCam')
    cam_obj = bpy.data.objects.new('InspectCam', cam_data)
    bpy.context.scene.collection.objects.link(cam_obj)
    cam_obj.location = (1.5, -2.5, 1.05)
    cam_obj.rotation_euler = (Vector((0, 0, 0.85)) - cam_obj.location).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.scene.camera = cam_obj

    sun_data = bpy.data.lights.new('Sun', type='SUN')
    sun_data.energy = 3.5
    sun_obj = bpy.data.objects.new('Sun', sun_data)
    bpy.context.scene.collection.objects.link(sun_obj)
    sun_obj.rotation_euler = (math.radians(40), 0, math.radians(-30))

    scene = bpy.context.scene
    world = bpy.data.worlds.new('StudioWorld')
    world.use_nodes = True
    bg = next((n for n in world.node_tree.nodes if n.type == 'BACKGROUND'), None)
    if bg:
        bg.inputs['Color'].default_value = (0.94, 0.90, 0.84, 1.0)
        bg.inputs['Strength'].default_value = 0.9
    scene.world = world
    scene.render.resolution_x = 480
    scene.render.resolution_y = 360
    scene.render.filepath = OUT_PNG
    try:
        scene.render.engine = 'BLENDER_EEVEE_NEXT'
    except TypeError:
        try:
            scene.render.engine = 'BLENDER_EEVEE'
        except TypeError:
            scene.render.engine = 'CYCLES'
            scene.cycles.samples = 16
    bpy.ops.render.render(write_still=True)
    print(f"Rendered {OUT_PNG}")


if __name__ == '__main__':
    main()
