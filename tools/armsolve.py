import math
def nrm(v):
    l=math.sqrt(sum(x*x for x in v)); return [x/l for x in v]
def cross(a,b): return [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]
def dot(a,b): return sum(x*y for x,y in zip(a,b))
def q_arc(a,b):
    """最短弧四元數 (x,y,z,w)：將單位向量 a 轉去 b（唔加多餘扭轉）"""
    a=nrm(a); b=nrm(b); d=dot(a,b)
    if d < -0.99999:
        ax=cross([0,1,0],a)
        if dot(ax,ax)<1e-6: ax=cross([0,0,1],a)
        ax=nrm(ax); return [ax[0],ax[1],ax[2],0.0]
    c=cross(a,b); q=[c[0],c[1],c[2],1+d]; l=math.sqrt(dot(q,q)); return [x/l for x in q]
def q_conj(q): return [-q[0],-q[1],-q[2],q[3]]
def q_rot(q,v):
    x,y,z,w=q; vx,vy,vz=v
    ix=w*vx+y*vz-z*vy; iy=w*vy+z*vx-x*vz; iz=w*vz+x*vy-y*vx; iw=-x*vx-y*vy-z*vz
    return [ix*w-iw*x-iy*z+iz*y, iy*w-iw*y-iz*x+ix*z, iz*w-iw*z-ix*y+iy*x]
def q_to_yxz(q):
    """three.js Euler 'YXZ'（度）"""
    x,y,z,w=q
    m11=1-2*(y*y+z*z); m13=2*(x*z+y*w)
    m21=2*(x*y+z*w); m22=1-2*(x*x+z*z); m23=2*(y*z-x*w)
    m31=2*(x*z-y*w); m33=1-2*(x*x+y*y)
    ex=math.asin(-max(-1,min(1,m23)))
    if abs(m23)<0.9999999: ey=math.atan2(m13,m33); ez=math.atan2(m21,m22)
    else: ey=math.atan2(-m31,m11); ez=0.0
    return [round(math.degrees(v),1) for v in (ex,ey,ez)]
def arm(side, upper, fore):
    """upper／fore：角色空間方向（+X 角色左、+Y 上、+Z 前）；基準 T 字：左臂 +X、右臂 -X"""
    r0=[1,0,0] if side=='l' else [-1,0,0]
    U=q_arc(r0,upper)
    u=q_rot(q_conj(U), nrm(fore))
    C=q_arc(r0,u)
    a=q_to_yxz(U); b=q_to_yxz(C)
    return f"'upperarm{side}': [{a[0]}, {a[1]}, {a[2]}], 'lowerarm{side}': [{b[0]}, {b[1]}, {b[2]}], 'hand{side}': [0, 0, 0],"
