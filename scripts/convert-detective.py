# blender -b --factory-startup -P scripts/convert-detective.py -- T-Pose.fbx intermediate.glb
# node scripts/retarget-detective.mjs intermediate.glb
import bpy
import sys
from pathlib import Path

source, output = sys.argv[sys.argv.index('--') + 1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.wm.fbx_import(filepath=str(Path(source).resolve()), use_anim=False)
rig, = [o for o in bpy.context.scene.objects if o.type == 'ARMATURE']
body, = [o for o in bpy.context.scene.objects if o.type == 'MESH']
for bone in rig.data.bones:
    bone.name = bone.name.removeprefix('mixamorig:')
bpy.context.view_layer.objects.active = rig
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
shader = next(n for n in body.data.materials[0].node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
shader.inputs['Roughness'].default_value = .78
shader.inputs['Metallic'].default_value = 0
bpy.ops.export_scene.gltf(filepath=str(Path(output).resolve()), export_format='GLB',
                          export_animations=False, export_image_format='JPEG', export_jpeg_quality=92)
