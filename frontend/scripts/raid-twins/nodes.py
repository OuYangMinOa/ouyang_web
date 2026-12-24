"""用算式寫 Blender 的材質節點：`a * b + 0.5`、`mix(x, y, t)`、`ramp(t, 停點)`，不用一個一個接線。"""
import bpy


class S:
    """一個節點的輸出（或一個常數）；加減乘除會變成節點"""

    def __init__(self, g, s, vec=False):
        self.g, self.s, self.vec = g, s, vec

    def _op(self, kind, o, swap=False):
        a, b = (o, self) if swap else (self, o)
        if self.vec or (isinstance(o, S) and o.vec) or isinstance(o, tuple):
            return self.g.vmath(kind, a, b)
        return self.g.math(kind, a, b)

    __add__ = lambda a, b: a._op('ADD', b)
    __radd__ = lambda a, b: a._op('ADD', b, True)
    __sub__ = lambda a, b: a._op('SUBTRACT', b)
    __rsub__ = lambda a, b: a._op('SUBTRACT', b, True)
    __mul__ = lambda a, b: a._op('MULTIPLY', b)
    __rmul__ = lambda a, b: a._op('MULTIPLY', b, True)
    __truediv__ = lambda a, b: a._op('DIVIDE', b)
    __rtruediv__ = lambda a, b: a._op('DIVIDE', b, True)
    __pow__ = lambda a, b: a.g.math('POWER', a, b)
    __neg__ = lambda a: a * -1.0
    x = property(lambda a: a.g.part(a, 0))
    y = property(lambda a: a.g.part(a, 1))
    z = property(lambda a: a.g.part(a, 2))


def rgb(c):
    """0xrrggbb → 線性顏色"""
    if isinstance(c, (tuple, list)):
        return (*c[:3], 1.0)
    v = [(c >> k & 255) / 255 for k in (16, 8, 0)]
    return (*[x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in v], 1.0)


class Graph:
    def __init__(self, tree):
        self.t = tree
        self.parts = {}

    def node(self, kind, inputs=None, out=0, **props):
        n = self.t.nodes.new('ShaderNode' + kind)
        for k, v in props.items():
            setattr(n, k, v)
        for k, v in (inputs or {}).items():
            self.put(n.inputs[k], v)
        o = n.outputs[out]
        return S(self, o, o.type in ('VECTOR',))

    def put(self, socket, v):
        if isinstance(v, S):
            self.t.links.new(v.s, socket)
        elif v is not None:
            if socket.type == 'RGBA' and isinstance(v, float):
                v = (v, v, v, 1.0)
            elif socket.type == 'RGBA' and isinstance(v, (int, tuple, list)):
                v = rgb(v)
            elif socket.type == 'VECTOR' and isinstance(v, (int, float)):
                v = (v, v, v)
            socket.default_value = v

    def math(self, kind, a, b=0.0, c=0.0, clamp=False):
        n = self.t.nodes.new('ShaderNodeMath')
        n.operation, n.use_clamp = kind, clamp
        for s, v in zip(n.inputs, (a, b, c)):
            self.put(s, v)
        return S(self, n.outputs[0])

    def vmath(self, kind, a, b=(0, 0, 0)):
        n = self.t.nodes.new('ShaderNodeVectorMath')
        n.operation = kind
        self.put(n.inputs[0], a), self.put(n.inputs[1], b)
        scalar = kind in ('DOT_PRODUCT', 'LENGTH', 'DISTANCE')
        return S(self, n.outputs[1 if scalar else 0], not scalar)

    def part(self, v, i):
        key = v.s.as_pointer()
        if key not in self.parts:
            n = self.t.nodes.new('ShaderNodeSeparateXYZ')
            self.put(n.inputs[0], v)
            self.parts[key] = n
        return S(self, self.parts[key].outputs[i])

    def xyz(self, x=0.0, y=0.0, z=0.0):
        n = self.t.nodes.new('ShaderNodeCombineXYZ')
        for s, v in zip(n.inputs, (x, y, z)):
            self.put(s, v)
        return S(self, n.outputs[0], True)

    # 常用的函式
    def smooth(self, x, a, b):
        n = self.t.nodes.new('ShaderNodeMapRange')
        n.interpolation_type = 'SMOOTHSTEP'
        for k, v in (('Value', x), ('From Min', a), ('From Max', b)):
            self.put(n.inputs[k], v)
        return S(self, n.outputs[0])

    def line(self, x, a, b, c=0.0, d=1.0):
        n = self.t.nodes.new('ShaderNodeMapRange')
        for k, v in (('Value', x), ('From Min', a), ('From Max', b), ('To Min', c), ('To Max', d)):
            self.put(n.inputs[k], v)
        return S(self, n.outputs[0])

    def sat(self, x):
        return self.math('MULTIPLY', x, 1.0, clamp=True)

    def mix(self, a, b, t):
        """兩個顏色混合"""
        n = self.t.nodes.new('ShaderNodeMix')
        n.data_type = 'RGBA'
        self.put(n.inputs[0], t), self.put(n.inputs[6], a), self.put(n.inputs[7], b)
        return S(self, n.outputs[2])

    def times(self, a, b, t=1.0, kind='MULTIPLY'):
        n = self.t.nodes.new('ShaderNodeMix')
        n.data_type, n.blend_type = 'RGBA', kind
        self.put(n.inputs[0], t), self.put(n.inputs[6], a), self.put(n.inputs[7], b)
        return S(self, n.outputs[2])

    def lerp(self, a, b, t):
        """兩個數字混合"""
        n = self.t.nodes.new('ShaderNodeMix')
        self.put(n.inputs[0], t), self.put(n.inputs[2], a), self.put(n.inputs[3], b)
        return S(self, n.outputs[0])

    def ramp(self, t, stops, kind='LINEAR'):
        n = self.t.nodes.new('ShaderNodeValToRGB')
        e = n.color_ramp
        e.interpolation = kind
        while len(e.elements) < len(stops):
            e.elements.new(0.5)
        for el, (p, c) in zip(e.elements, stops):
            el.position, el.color = p, rgb(c)
        self.put(n.inputs[0], t)
        return S(self, n.outputs[0])

    def noise(self, v, scale, detail=3.0, rough=0.5, warp=0.0, color=False):
        return self.node('TexNoise', {'Vector': v, 'Scale': scale, 'Detail': detail, 'Roughness': rough, 'Distortion': warp}, out=1 if color else 0)

    def cells(self, v, scale, feature='F1', out='Distance', rand=1.0):
        return self.node('TexVoronoi', {'Vector': v, 'Scale': scale, 'Randomness': rand}, out=out, feature=feature)

    def attr(self, name, out='Fac', kind='GEOMETRY'):
        n = self.t.nodes.new('ShaderNodeAttribute')
        n.attribute_name, n.attribute_type = name, kind
        return S(self, n.outputs[out], out == 'Vector')

    def uv(self):
        return self.node('TexCoord', out='UV')

    def object(self):
        return self.node('TexCoord', out='Object')

    def place(self):
        return self.node('NewGeometry', out='Position')

    def facing(self, blend=0.5):
        return self.node('LayerWeight', {'Blend': blend}, out='Facing')

    def bump(self, height, strength=0.3, distance=0.02):
        return self.node('Bump', {'Height': height, 'Strength': strength, 'Distance': distance})

    def image(self, im, uv=None, color=False, extend='REPEAT'):
        n = self.t.nodes.new('ShaderNodeTexImage')
        n.image, n.extension = im, extend
        im.colorspace_settings.name = 'sRGB' if color else 'Non-Color'
        if uv is not None:
            self.put(n.inputs[0], uv)
        return S(self, n.outputs[0]), S(self, n.outputs[1])

    def add(self, a, b):
        n = self.t.nodes.new('ShaderNodeAddShader')
        self.put(n.inputs[0], a), self.put(n.inputs[1], b)
        return S(self, n.outputs[0])

    def blend(self, a, b, t):
        """兩個著色器混合"""
        n = self.t.nodes.new('ShaderNodeMixShader')
        self.put(n.inputs[0], t), self.put(n.inputs[1], a), self.put(n.inputs[2], b)
        return S(self, n.outputs[0])

    def emit(self, color, power=1.0):
        return self.node('Emission', {'Color': color, 'Strength': power})

    def clear(self, color=(1, 1, 1)):
        return self.node('BsdfTransparent', {'Color': color})

    def surface(self, **k):
        """Principled：`color`、`metal`、`rough`、`normal`、`glow`＋`power`、`alpha`、`skin`（次表面）、`coat`、`sheen`、`spec`"""
        names = {
            'color': 'Base Color', 'metal': 'Metallic', 'rough': 'Roughness', 'normal': 'Normal', 'glow': 'Emission Color', 'power': 'Emission Strength', 'alpha': 'Alpha',
            'skin': 'Subsurface Weight', 'depth': 'Subsurface Scale', 'radius': 'Subsurface Radius', 'coat': 'Coat Weight', 'coat_rough': 'Coat Roughness', 'sheen': 'Sheen Weight', 'sheen_color': 'Sheen Tint',
            'spec': 'Specular IOR Level', 'ior': 'IOR', 'through': 'Transmission Weight', 'coat_normal': 'Coat Normal',
        }  # fmt: skip
        return self.node('BsdfPrincipled', {names[a]: b for a, b in k.items() if b is not None})


#: 空氣：每個材質最後都過一次（`stage.air` 設定顏色和濃度）
AIR = {'color': (0.1, 0.05, 0.08), 'glow': (0.6, 0.3, 0.2), 'density': 0.0045, 'toward': (0.0, 1.0, 0.3)}


def _air():
    """遠的、貼地的東西蒙上一層霧（只對鏡頭看出去的光線）。全部材質共用一個節點群組，改一次就好"""
    g = bpy.data.node_groups.get('air')
    if g:
        return g
    g = bpy.data.node_groups.new('air', 'ShaderNodeTree')
    for name, way, kind in (('Shader', 'INPUT', 'NodeSocketShader'), ('Less', 'INPUT', 'NodeSocketFloat'), ('Shader', 'OUTPUT', 'NodeSocketShader')):
        g.interface.new_socket(name, in_out=way, socket_type=kind)
    q = Graph(g)
    i, o = g.nodes.new('NodeGroupInput'), g.nodes.new('NodeGroupOutput')
    val = lambda name, v: _value(q, name, v)
    cam = q.node('CameraData', out='View Distance')
    p = q.place()
    ray = q.node('LightPath', out='Is Camera Ray')
    low = q.math('EXPONENT', q.math('MAXIMUM', p.z + 0.5, 0.0) * -0.2)
    near = q.math('MAXIMUM', q.math('MINIMUM', cam, 140.0) - 14.0, 0.0) * q.lerp(0.0011, 0.0075, low)
    far = (q.math('MINIMUM', cam, 260.0) * val('density', AIR['density'])) ** 2.0 * 0.5
    fog = (1.0 - q.math('EXPONENT', (near + far) * -1.0)) * 0.92 * ray * S(q, i.outputs[1])
    view = q.node('NewGeometry', out='Incoming') * (-1.0, -1.0, -1.0)
    to = q.math('MAXIMUM', q.vmath('DOT_PRODUCT', view, _vector(q, 'toward', AIR['toward'])), 0.0) ** 5.0
    c = q.mix(_color(q, 'color', AIR['color']), _color(q, 'glow', AIR['glow']), to * 0.5 + 0.03)
    q.put(o.inputs[0], q.blend(S(q, i.outputs[0]), q.emit(c), fog))
    return g


def _value(q, name, v):
    n = q.t.nodes.new('ShaderNodeValue')
    n.name = name
    n.outputs[0].default_value = v
    return S(q, n.outputs[0])


def _color(q, name, v):
    n = q.t.nodes.new('ShaderNodeRGB')
    n.name = name
    n.outputs[0].default_value = rgb(v)
    return S(q, n.outputs[0])


def _vector(q, name, v):
    n = q.t.nodes.new('ShaderNodeCombineXYZ')
    n.name = name
    for s, x in zip(n.inputs, v):
        s.default_value = x
    return S(q, n.outputs[0], True)


def set_air(color=None, glow=None, density=None, toward=None):
    t = _air().nodes
    if color is not None:
        t['color'].outputs[0].default_value = rgb(color)
    if glow is not None:
        t['glow'].outputs[0].default_value = rgb(glow)
    if density is not None:
        t['density'].outputs[0].default_value = density
    if toward is not None:
        for s, x in zip(t['toward'].inputs, toward):
            s.default_value = x


def material(name, fn, less=1.0, cache=True):
    """`fn(g)` 回傳著色器；同名的只做一次。`less` 是空氣打幾折（0 是完全沒有霧）"""
    m = bpy.data.materials.get(name)
    if m and cache:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.cycles.emission_sampling = 'NONE'
    m.node_tree.nodes.clear()
    g = Graph(m.node_tree)
    out = fn(g)
    air = m.node_tree.nodes.new('ShaderNodeGroup')
    air.node_tree = _air()
    g.put(air.inputs[0], out)
    air.inputs[1].default_value = less
    end = m.node_tree.nodes.new('ShaderNodeOutputMaterial')
    m.node_tree.links.new(air.outputs[0], end.inputs[0])
    return m
