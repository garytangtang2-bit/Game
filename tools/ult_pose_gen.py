"""
大招「武俠御劍」動作生成器（Gary 12-10：手手腳腳要似中國功夫；先打幾式，再舉高法杖、向下施法、收杖指向後）
用法：python -I tools/ult_pose_gen.py  → 直接改寫 src/gameplay/character/castClips/heavyClips.ts 入面 ultimate 嘅 frames
所有方向都係角色空間（+X 角色左、+Y 上、+Z 前），由 armsolve 嘅最短弧換成 CastClipBuilder 用嘅 YXZ 度數；
軀幹（hips／spine／chest）嘅旋轉會先抵銷，所以手腳方向係「最終喺世界見到嘅方向」。
"""
import math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from armsolve import nrm, q_arc, q_conj, q_rot, q_to_yxz

def q_mul(a, b):
    ax, ay, az, aw = a; bx, by, bz, bw = b
    return [aw*bx+ax*bw+ay*bz-az*by, aw*by-ax*bz+ay*bw+az*bx, aw*bz+ax*by-ay*bx+az*bw, aw*bw-ax*bx-ay*by-az*bz]
def q_axis(ax, deg):
    h = math.radians(deg) / 2; s = math.sin(h)
    return [ax[0]*s, ax[1]*s, ax[2]*s, math.cos(h)]
def q_yxz(d):
    """CastClipBuilder：Euler(x,y,z,'YXZ') → q = qy·qx·qz"""
    return q_mul(q_mul(q_axis([0,1,0], d[1]), q_axis([1,0,0], d[0])), q_axis([0,0,1], d[2]))

# ── 模型量度 ──
# HeroProportions 會非均勻縮放骨骼（大腿沿骨 ×2、上臂 ×1.6、手腕 ×0.52…），子骨一屈就會被父骨縮放拉歪：
# 所以求解時先將目標方向「反縮放」返父骨本地空間，再計旋轉；盆骨高度亦用縮放後嘅骨長計（實測 page 數值）
import json, struct
def _glb_rest():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    f = open(os.path.join(root, 'public/assets/models/mage_player.glb'), 'rb').read()
    n = struct.unpack('<I', f[12:16])[0]; j = json.loads(f[20:20+n]); N = j['nodes']
    par = {}
    for i, nd in enumerate(N):
        for c in nd.get('children', []): par[c] = i
    out = {}
    for i, nd in enumerate(N):
        chain = []; k = i
        while k is not None: chain.append(k); k = par.get(k)
        q = [0, 0, 0, 1]
        for k in reversed(chain): q = q_mul(q, N[k].get('rotation', [0, 0, 0, 1]))
        out[nd.get('name', '').replace('.', '')] = q
    return out
REST_Q = _glb_rest()
SCALE = {  # 實測 HeroProportions 後嘅骨骼本地縮放
    'upperleg': [0.96, 2.0, 0.96], 'lowerleg': [1.0, 1.2, 1.0],
    'upperarm': [0.74, 1.6, 0.74], 'lowerarm': [1.0, 0.938, 1.0], 'wrist': [1.054, 0.52, 1.054],
}
SEG = {'thigh': 0.227, 'shin': 0.149}
HIP_JOINT = {'l': [0.171, 0.114, 0.0], 'r': [-0.171, 0.114, 0.0]}
LEG_REST = [0.0, -0.999, 0.035]; SHIN_REST = [0.0, -0.984, -0.177]; FOOT_REST = [0.0, -0.72, 0.694]
ARM_REST = {'l': [1, 0, 0], 'r': [-1, 0, 0]}
STAFF_LOCAL = [0.180, 0.372, 0.910]   # 實測：staffTipAnchor 喺 handr 本地（含縮放）座標嘅方向

def unscale(R, S, v):
    """世界方向 v 經過「父骨世界旋轉 R、本地縮放 S」：回傳未縮放前應該指嘅方向"""
    l = q_rot(q_conj(R), v)
    return q_rot(R, nrm([l[0]/S[0], l[1]/S[1], l[2]/S[2]]))
def scaled(R, S, v):
    l = q_rot(q_conj(R), v)
    return q_rot(R, [l[0]*S[0], l[1]*S[1], l[2]*S[2]])

def fmt(d): return f"[{d[0]}, {d[1]}, {d[2]}]"

def frame(t, note, torso, L, R, legs, staff=None, airborne=False, hip_xz=(0.0, 0.0)):
    hips, spine, chest, head = torso
    Hq = q_yxz(hips); Tq = q_mul(q_mul(Hq, q_yxz(spine)), q_yxz(chest))
    bones = [f"hips: {fmt(hips)}, spine: {fmt(spine)}, chest: {fmt(chest)}, head: {fmt(head)},"]
    for side, (up, fore) in (('l', L), ('r', R)):
        U = q_arc(ARM_REST[side], q_rot(q_conj(Tq), nrm(up)))
        TU = q_mul(Tq, U)
        Rua = q_mul(TU, REST_Q['upperarm' + side])
        C = q_arc(ARM_REST[side], q_rot(q_conj(TU), unscale(Rua, SCALE['upperarm'], nrm(fore))))
        hand = [0, 0, 0]
        if side == 'r' and staff is not None:
            TUC = q_mul(TU, C)
            Rla = q_mul(TUC, REST_Q['lowerarmr']); Rw = q_mul(TUC, REST_Q['wristr'])
            w = unscale(Rua, SCALE['upperarm'], nrm(staff))
            w = unscale(Rla, SCALE['lowerarm'], w)
            w = unscale(Rw, SCALE['wrist'], w)
            s0 = q_rot(REST_Q['handr'], nrm(STAFF_LOCAL))
            hand = q_to_yxz(q_arc(s0, q_rot(q_conj(TUC), w)))
        bones.append(f"'upperarm{side}': {fmt(q_to_yxz(U))}, 'lowerarm{side}': {fmt(q_to_yxz(C))}, 'hand{side}': {fmt(hand)},")
    need = []
    for side in ('l', 'r'):
        th, sh, grounded = legs[side]
        UL = q_arc(LEG_REST, q_rot(q_conj(Hq), nrm(th)))
        HU = q_mul(Hq, UL); Rul = q_mul(HU, REST_Q['upperleg' + side])
        sh_u = unscale(Rul, SCALE['upperleg'], nrm(sh))
        LL = q_arc(SHIN_REST, q_rot(q_conj(HU), sh_u))
        HUL = q_mul(HU, LL); Rll = q_mul(HUL, REST_Q['lowerleg' + side])
        # 腳掌：落地時保持基準方向（放平）；半空跟小腿自然垂
        if grounded:
            ft = unscale(Rul, SCALE['upperleg'], nrm(FOOT_REST)); ft = unscale(Rll, SCALE['lowerleg'], ft)
            F = q_arc(FOOT_REST, q_rot(q_conj(HUL), ft)); foot = q_to_yxz(F)
        else:
            foot = [0, 0, 0]
        bones.append(f"'upperleg{side}': {fmt(q_to_yxz(UL))}, 'lowerleg{side}': {fmt(q_to_yxz(LL))}, 'foot{side}': {fmt(foot)},")
        if grounded:
            def ankle(Hq_, Rul_, thd, shu, Rll_):
                j = q_rot(Hq_, HIP_JOINT[side])
                v1 = [x * SEG['thigh'] * SCALE['upperleg'][1] for x in thd]
                v2 = scaled(Rul_, SCALE['upperleg'], [x * SEG['shin'] * SCALE['lowerleg'][1] for x in shu])
                return j[1] + v1[1] + v2[1]
            posed = ankle(Hq, Rul, nrm(th), sh_u, Rll)
            R0 = REST_Q['upperleg' + side]
            rest = ankle([0, 0, 0, 1], R0, LEG_REST, nrm(SHIN_REST), None)
            need.append(rest - posed)
    hy = round(max(need), 3) if (need and not airborne) else 0.0
    return t, note, hy, hip_xz, bones

def emit(frames):
    out = []
    for t, note, hy, (hx, hz), bones in frames:
        body = "\n          ".join(bones)
        out.append(f"""      // {note}
      {{
        t: {t},
        hipOffset: [{hx}, {hy}, {hz}],
        bones: {{
          {body}
        }},
      }},
""")
    return ''.join(out)

# ── 動作表（t＝片段比例；大招運鏡用 2.8 s 前搖，片段半速播成 6.8 s：0.4118＝2.8 s 出手、0.25≈1.7 s 起跳、
#    0.594≈4.05 s 火神劍命中、約 0.72＝4.9 s 運鏡完結交返控制）──
Z = [0, 0, 0]
IDLE_L = ([0.22, -0.97, 0.08], [0.12, -0.9, 0.4]); IDLE_R = ([-0.22, -0.97, 0.08], [-0.12, -0.9, 0.4])
STAND = {'l': ([0.02, -1, 0.03], [0, -0.98, -0.18], True), 'r': ([-0.02, -1, 0.03], [0, -0.98, -0.18], True)}
HORSE = {'l': ([0.5, -0.55, 0.67], [0.12, -0.99, 0.05], True), 'r': ([-0.5, -0.55, 0.67], [-0.12, -0.99, 0.05], True)}
BOW = {'l': ([0.2, -0.45, 0.87], [0.05, -0.99, 0.12], True), 'r': ([-0.22, -0.5, -0.84], [-0.2, -0.5, -0.84], True)}   # 後腿 y −0.5：兩腳需要嘅盆骨高度一致（前 −0.403／後 −0.396）
CRANE = {'l': ([0.12, 0.05, 1.0], [0.02, -1, 0.12], False), 'r': ([-0.03, -1, 0.02], [0, -0.99, -0.12], True)}
FLY = {'l': ([0.12, -0.2, 0.98], [0.0, -0.98, -0.25], False), 'r': ([-0.06, -0.85, -0.5], [-0.03, -0.6, -0.8], False)}
DIVE = {'l': ([0.12, -0.5, 0.86], [0.02, -1, 0.0], False), 'r': ([-0.06, -0.6, -0.8], [-0.05, -0.55, -0.83], False)}
FLOAT = {'l': ([0.1, -0.45, 0.89], [0.0, -0.95, -0.3], False), 'r': ([-0.05, -1, 0.05], [-0.03, -0.99, -0.1], False)}
JUE = ([0.15, -0.4, 0.9], [0.0, 0.95, 0.3])          # 左手立掌喺胸前
STAFF_DOWN = [0.0, -0.45, 0.9]

def avg(a, b): return nrm([(x + y) / 2 for x, y in zip(nrm(a), nrm(b))])
def mid(a, b): return (avg(a[0], b[0]), avg(a[1], b[1]))

PUSH = (([4, 12, 0], [2, 6, 0], [2, 8, 0], [0, -14, 0]),
        ([0.12, 0.05, 1.0], [0.08, 0.1, 1.0]), ([-0.3, -0.75, -0.6], [-0.05, -0.1, 1.0]), HORSE, [-0.2, 0.7, -0.7])
BOWSW = (([8, -18, 0], [6, -10, 0], [6, -10, 0], [0, 12, 0]),
         JUE, ([-0.45, 0.12, 0.88], [-0.2, 0.1, 0.97]), BOW, [0.75, 0.05, 0.66])
CRANESP = (([-2, 0, 0], [-4, 0, 0], [-4, 0, 0], [-6, 0, 0]),
           JUE, ([-0.4, 0.85, 0.3], [-0.2, 0.95, 0.2]), CRANE, [-0.3, 0.9, 0.3])

def between(t, note, A, B):
    """兩式之間嘅過渡格：手腳方向取中間，盆骨高度按中間姿勢重新計（線性插值盆骨會令腳插落地）"""
    torso = tuple([(x + y) / 2 for x, y in zip(a, b)] for a, b in zip(A[0], B[0]))
    legs = {k: (avg(A[3][k][0], B[3][k][0]), avg(A[3][k][1], B[3][k][1]), A[3][k][2] and B[3][k][2]) for k in 'lr'}
    return frame(t, note, torso, mid(A[1], B[1]), mid(A[2], B[2]), legs, staff=avg(A[4], B[4]))

FRAMES = [
    frame(0.0, "起始：垂手企定", (Z, Z, Z, Z), IDLE_L, IDLE_R, STAND),
    frame(0.03, "落馬步途中（過渡格：盆骨同腳角度一齊計，避免線性插值令腳插落地）", ([2, 0, 0], Z, [-2, 0, 0], Z),
          mid(IDLE_L, ([0.3, -0.75, -0.6], [0.05, -0.1, 1.0])), mid(IDLE_R, ([-0.3, -0.75, -0.6], [-0.05, -0.1, 1.0])),
          {k: (avg(STAND[k][0], HORSE[k][0]), avg(STAND[k][1], HORSE[k][1]), True) for k in 'lr'}),
    frame(0.06, "一式・起勢：落馬步，雙拳收腰，法杖直豎身側",
          ([4, 0, 0], [0, 0, 0], [-4, 0, 0], [0, 0, 0]),
          ([0.3, -0.75, -0.6], [0.05, -0.1, 1.0]), ([-0.3, -0.75, -0.6], [-0.05, -0.1, 1.0]), HORSE, staff=[0.0, 1.0, 0.05]),
    frame(0.12, "二式・推掌：馬步不動，左掌全力推出，法杖收腰斜指後上", *PUSH[:4], staff=PUSH[4]),
    between(0.155, "推掌轉弓步途中（過渡格）", PUSH, BOWSW),
    frame(0.19, "三式・弓步掄杖：左腳弓步向前，法杖由右向左橫掃，左掌回護胸前", *BOWSW[:4], staff=BOWSW[4]),
    between(0.22, "弓步轉金雞獨立途中（過渡格）", BOWSW, CRANESP),
    frame(0.25, "四式・金雞獨立：右腳企直、左膝提到腰，法杖斜舉過頭，左掌立喺胸前", *CRANESP[:4], staff=CRANESP[4], hip_xz=(-0.03, 0.0)),
    frame(0.36, "舉高法杖（凌空）：躍上半空，右臂伸盡將法杖舉向天頂魔法陣，左臂側展平衡，抬頭",
          ([-6, 0, 0], [-8, 0, 0], [-10, 0, 0], [-22, 0, 0]),
          ([0.95, 0.28, 0.1], [0.9, 0.42, 0.1]), ([-0.12, 0.99, 0.02], [-0.05, 1.0, 0.0]), FLY, staff=[0.0, 1.0, 0.12], airborne=True),
    frame(0.4118, "向下施法（1.40 s 出手）：法杖由頭頂猛劈落，杖頭指住 Boss 下方，左臂向後展開，身體前撲",
          ([10, 0, 0], [10, 0, 0], [12, 0, 0], [6, 0, 0]),
          ([0.5, 0.1, -0.86], [0.42, 0.3, -0.86]), ([-0.15, -0.2, 0.97], [-0.08, -0.3, 0.95]), DIVE, staff=STAFF_DOWN, airborne=True),
    frame(0.49, "御劍：法杖一直指住 Boss，身體前撲撐住",
          ([12, 0, 0], [12, 0, 0], [14, 0, 0], [4, 0, 0]),
          ([0.5, 0.15, -0.85], [0.42, 0.32, -0.85]), ([-0.15, -0.15, 0.98], [-0.08, -0.25, 0.96]), DIVE, staff=STAFF_DOWN, airborne=True),
    frame(0.55, "劍落：法杖跟住劍勢再壓低",
          ([14, 0, 0], [12, 0, 0], [16, 0, 0], [4, 0, 0]),
          ([0.5, 0.15, -0.85], [0.42, 0.32, -0.85]), ([-0.12, -0.35, 0.93], [-0.06, -0.5, 0.86]), DIVE, staff=[0.0, -0.65, 0.76], airborne=True),
    frame(0.60, "收杖（命中約 4.05 s）：法杖一抽收到身後、杖頭指向後下，左掌立喺胸前收勢，身體挺直",
          ([-4, 0, 0], [-4, 0, 0], [-6, 0, 0], [-2, 0, 0]),
          JUE, ([-0.35, -0.45, -0.82], [-0.3, -0.35, -0.89]), FLOAT, staff=[-0.1, -0.35, -0.93], airborne=True),
    frame(0.68, "收勢定格", ([-3, 0, 0], [-3, 0, 0], [-5, 0, 0], [-2, 0, 0]),
          JUE, ([-0.35, -0.45, -0.82], [-0.3, -0.35, -0.89]), FLOAT, staff=[-0.1, -0.35, -0.93], airborne=True),
    frame(0.76, "放鬆", ([-1, 0, 0], [-1, 0, 0], [-2, 0, 0], [0, 0, 0]),
          ([0.2, -0.95, 0.2], [0.1, -0.8, 0.6]), IDLE_R, FLOAT, airborne=True),
    frame(0.84, "回到垂手（同待機銜接）", (Z, Z, Z, Z), IDLE_L, IDLE_R, STAND),
    frame(1.0, "垂手", (Z, Z, Z, Z), IDLE_L, IDLE_R, STAND),
]

# 垂手格用待機盆骨高度（實測 rest 推算有 2 cm 誤差，會令起手一刻腳插落地）
FRAMES = [(t, n, (0.0 if '垂手' in n else hy), xz, b) for (t, n, hy, xz, b) in FRAMES]
# 實測校正（運鏡入面量腳高）：落馬步過渡格仲有一隻腳陷 10 cm（同待機動作淡出重疊）→ 盆骨升 0.06
HIP_FIX = {0.03: 0.06}
FRAMES = [(t, n, round(hy + HIP_FIX.get(t, 0.0), 3), xz, b) for (t, n, hy, xz, b) in FRAMES]

if __name__ == '__main__':
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    p = os.path.join(root, 'src/gameplay/character/castClips/heavyClips.ts')
    s = open(p, encoding='utf-8').read()
    a = s.index("kind: 'ultimate'")
    i = s.index("    frames: [\n", a) + len("    frames: [\n")
    j = s.index("    ],\n  },\n];", i)
    s = s[:i] + emit(FRAMES) + s[j:]
    open(p, 'w', encoding='utf-8').write(s)
    for t, note, hy, _, b in FRAMES:
        print(t, 'hipY', hy, '|', b[-2].split("'foot")[0][:60])
