# blender -b -P studio.py -- <full|small> <size> <samples> <out.png>
import bpy,sys,math
from mathutils import Vector
C,SIZE,SPP,OUT=sys.argv[sys.argv.index('--')+1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
S=bpy.context.scene
def lin(h):
    v=[int(h[i:i+2],16)/255 for i in(1,3,5)]
    return tuple(x/12.92 if x<=.04045 else((x+.055)/1.055)**2.4 for x in v)+(1,)
def mat(h,rough=.3,metal=0,trans=0,coat=0,emit=0,ior=1.45):
    m=bpy.data.materials.new('m');m.use_nodes=True
    b=next(x for x in m.node_tree.nodes if x.type=='BSDF_PRINCIPLED').inputs
    b['Base Color'].default_value=lin(h);b['Roughness'].default_value=rough;b['Metallic'].default_value=metal
    b['Transmission Weight'].default_value=trans;b['Coat Weight'].default_value=coat;b['Coat Roughness'].default_value=.04;b['IOR'].default_value=ior
    b['Emission Color'].default_value=lin(h);b['Emission Strength'].default_value=emit
    return m
def box(x,y,z,w,d,h,r,m):
    bpy.ops.mesh.primitive_cube_add(size=1,location=(x,y,z));o=bpy.context.object;o.scale=(w,d,h)
    bpy.ops.object.transform_apply(location=False,scale=True)
    b=o.modifiers.new('b','BEVEL');b.width=r;b.segments=14;b.limit_method='NONE'
    for f in o.data.polygons:f.use_smooth=True
    o.data.materials.append(m);return o
def floor(h,rough=.4):
    bpy.ops.mesh.primitive_plane_add(size=200);bpy.context.object.data.materials.append(mat(h,rough))
def light(loc,sx,sy,e,col=(1,1,1),at=(0,0,0)):
    bpy.ops.object.light_add(type='AREA',location=loc);o=bpy.context.object;o.data.shape='RECTANGLE';o.data.size=sx;o.data.size_y=sy;o.data.energy=e;o.data.color=col
    o.rotation_euler=(Vector(at)-Vector(loc)).to_track_quat('-Z','Y').to_euler()
def camera(loc,at,scale):
    bpy.ops.object.camera_add(location=loc);c=bpy.context.object;S.camera=c;c.data.type='ORTHO';c.data.ortho_scale=scale
    c.rotation_euler=(Vector(at)-Vector(loc)).to_track_quat('-Z','Y').to_euler()
# The icon: a field of black lacquered keys, the one the model picks lit red.
# "full" is every size from 64px up; "small" (16, 32) has fewer, bigger keys.
M=dict(laque=dict(rough=.3,coat=.6),lum=dict(rough=.2,coat=1,emit=.9))
floor_,key,km,hot,hm,world,power='#0b0b0d','#26262c','laque','#ff2a1a','lum',.12,1
SMALL=C=='small'
floor(floor_,.35)
dark=mat(key,**M[km]);red=mat(hot,**M[hm])
for i in range(-5,6):
    for j in range(-5,6):
        d=math.hypot(i,j);t=math.exp(-d*d/1.35);h=.5+1.75*t
        m=red if d==0 else dark
        box(i*1.07,j*1.07,h/2,.95,.95,h,.17,m)
camera((-10,-10,12.5),(0,0,1.25 if SMALL else .85),3.3 if SMALL else 5.1)
light((-7,3,7),3,8,1300*power);light((6,-6,6),1.2,8,420*power,(1,.9,.86));light((0,7,9),9,2,500*power)
w=bpy.data.worlds.new('w');S.world=w;w.use_nodes=True
for n in w.node_tree.nodes:
    if n.type=='BACKGROUND':n.inputs[0].default_value=(1,1,1,1);n.inputs[1].default_value=world
S.render.engine='CYCLES';S.cycles.samples=int(SPP);S.cycles.use_denoising=True
p=bpy.context.preferences.addons['cycles'].preferences;p.compute_device_type='METAL';p.get_devices()
for d in p.devices:d.use=True
S.cycles.device='GPU';S.view_settings.view_transform='Standard'
S.render.resolution_x=S.render.resolution_y=int(SIZE);S.render.filepath=OUT
bpy.ops.render.render(write_still=True)
