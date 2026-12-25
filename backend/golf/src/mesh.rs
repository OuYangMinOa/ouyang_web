//! 三角網格：球碰到哪裡（`Mesh::near` 找附近的三角形、`Tri::touch` 算接觸點）。
//!
//! 一大片平的或彎的球道是很多三角形拼起來的，球滾過拼縫時不能被「絆到」。
//! 建立時先看每一條邊：兩邊接起來是平的或凹的，那條邊不算數（旁邊那一面自己會擋住球），
//! 只有凸出來的稜角和網格的邊緣才會用「邊」的方向把球推開。

use crate::math::{V3, v3};

/// 球心最多可以陷到表面後面多少還推得回來；再多就當作在背面（牆有厚度，背面是另一片）
const BACK: f64 = 0.05;
/// 兩個面的夾角小於這個（弧度的正弦）當作平的
const FLAT: f64 = 0.012;
/// 凸出來的角度（正切）超過這個，不管三角形多長都算稜角
const BENT: f64 = 0.1;

#[derive(Clone, Copy, Debug)]
pub struct Tri {
    pub a: V3,
    pub b: V3,
    pub c: V3,
    pub n: V3,
    /// 表面是什麼，見 `surface.rs`
    pub mat: u8,
    /// 哪幾條邊是稜角：1 是 ab、2 是 bc、4 是 ca
    sharp: u8,
    /// 三個角連著的邊（不算稜角的）最多往外折多少（正切），見 `touch`
    fold: f64,
}

/// 球心附近的一個接觸點
#[derive(Clone, Copy, Debug)]
pub struct Touch {
    /// 球心離表面多遠（陷進去是負的）
    pub gap: f64,
    /// 往外的方向
    pub n: V3,
    pub at: V3,
    pub mat: u8,
}

/// 三角形上離 `p` 最近的點，和它在哪一區：0 是面，1、2、4 是邊 ab、bc、ca，兩條邊加起來是它們的頂點
fn closest(t: &Tri, p: V3) -> (V3, u8) {
    let (ab, ac, ap) = (t.b - t.a, t.c - t.a, p - t.a);
    let (d1, d2) = (ab.dot(ap), ac.dot(ap));
    if d1 <= 0.0 && d2 <= 0.0 {
        return (t.a, 1 | 4);
    }
    let bp = p - t.b;
    let (d3, d4) = (ab.dot(bp), ac.dot(bp));
    if d3 >= 0.0 && d4 <= d3 {
        return (t.b, 1 | 2);
    }
    let vc = d1 * d4 - d3 * d2;
    if vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0 {
        return (t.a + ab * (d1 / (d1 - d3)), 1);
    }
    let cp = p - t.c;
    let (d5, d6) = (ab.dot(cp), ac.dot(cp));
    if d6 >= 0.0 && d5 <= d6 {
        return (t.c, 2 | 4);
    }
    let vb = d5 * d2 - d1 * d6;
    if vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0 {
        return (t.a + ac * (d2 / (d2 - d6)), 4);
    }
    let va = d3 * d6 - d5 * d4;
    if va <= 0.0 && d4 - d3 >= 0.0 && d5 - d6 >= 0.0 {
        return (t.b + (t.c - t.b) * ((d4 - d3) / ((d4 - d3) + (d5 - d6))), 2);
    }
    let k = 1.0 / (va + vb + vc);
    (t.a + ab * (vb * k) + ac * (vc * k), 0)
}

impl Tri {
    /// 球心在 `p`、離表面 `reach` 以內的接觸點
    pub fn touch(&self, p: V3, reach: f64) -> Option<Touch> {
        let side = (p - self.a).dot(self.n);
        if side > reach || side < -BACK {
            return None;
        }
        let (at, zone) = closest(self, p);
        if zone == 0 {
            return Some(Touch { gap: side, n: self.n, at, mat: self.mat });
        }
        let d = p - at;
        let far = d.len2();
        // 正好在邊的上方：跟在面上一樣（兩片拼起來的地方，兩邊都會說是「邊」）。
        // 稍微往外折的兩片中間還有一道細縫，球心在縫裡的時候兩邊也都說是「邊」；
        // 沒有接住的話，沿著折線滾的球會陷進地板（貼著牆滾，球心常常就在折線上）
        let slack = if self.sharp & zone == 0 { self.fold * side } else { 0.0 };
        if far - side * side < slack * slack + 1e-9 {
            return Some(Touch { gap: side, n: self.n, at, mat: self.mat });
        }
        if side <= 0.0 || far > reach * reach || self.sharp & zone == 0 {
            return None;
        }
        let gap = far.sqrt();
        if gap < 1e-9 {
            return None;
        }
        Some(Touch { gap, n: d * (1.0 / gap), at, mat: self.mat })
    }

    /// 從 `from` 到 `to` 這一段在哪裡穿過去（0～1）；兩面都算
    fn cut(&self, from: V3, way: V3) -> Option<f64> {
        let (e1, e2) = (self.b - self.a, self.c - self.a);
        let h = way.cross(e2);
        let det = e1.dot(h);
        if det.abs() < 1e-12 {
            return None;
        }
        let s = from - self.a;
        let u = s.dot(h) / det;
        let q = s.cross(e1);
        let v = way.dot(q) / det;
        let t = e2.dot(q) / det;
        (u >= 0.0 && v >= 0.0 && u + v <= 1.0 && (0.0..=1.0).contains(&t)).then_some(t)
    }
}

#[derive(Clone, Copy, Debug)]
struct Node {
    lo: V3,
    hi: V3,
    /// 葉子：從第幾個三角形開始；不是葉子：右邊那一半是第幾個節點（左邊就是下一個）
    at: u32,
    /// 葉子有幾個三角形；0 表示不是葉子
    count: u32,
}

#[derive(Clone, Debug, Default)]
pub struct Mesh {
    pub tris: Vec<Tri>,
    nodes: Vec<Node>,
}

const LEAF: usize = 4;

impl Mesh {
    /// `points` 要先把重複的點合起來，才知道哪些邊是接在一起的
    pub fn new(points: &[V3], faces: &[[u32; 3]], mats: &[u8]) -> Self {
        let mut tris = Vec::with_capacity(faces.len());
        let mut kept = Vec::with_capacity(faces.len());
        for (f, &mat) in faces.iter().zip(mats) {
            let [a, b, c] = f.map(|i| points[i as usize]);
            let n = (b - a).cross(c - a);
            if n.len() > 1e-10 {
                tris.push(Tri { a, b, c, n: n.unit(), mat, sharp: 0, fold: 0.0 });
                kept.push(*f);
            }
        }
        mark_edges(&mut tris, &kept);
        let mut nodes = Vec::with_capacity(tris.len());
        if !tris.is_empty() {
            let mut order: Vec<u32> = (0..tris.len() as u32).collect();
            build(&tris, &mut order, 0, &mut nodes);
            tris = order.iter().map(|&i| tris[i as usize]).collect();
        }
        Self { tris, nodes }
    }

    pub fn bounds(&self) -> Option<(V3, V3)> {
        self.nodes.first().map(|n| (n.lo, n.hi))
    }

    /// 對外框跟 `lo`～`hi` 重疊的每一群三角形呼叫 `visit`
    pub fn near(&self, lo: V3, hi: V3, mut visit: impl FnMut(&Tri)) {
        if self.nodes.is_empty() {
            return;
        }
        let mut stack = [0u32; 48];
        let mut top = 1;
        while top > 0 {
            top -= 1;
            let i = stack[top] as usize;
            let n = &self.nodes[i];
            if n.lo.x > hi.x || n.hi.x < lo.x || n.lo.y > hi.y || n.hi.y < lo.y || n.lo.z > hi.z || n.hi.z < lo.z {
                continue;
            }
            if n.count > 0 {
                for t in &self.tris[n.at as usize..(n.at + n.count) as usize] {
                    visit(t);
                }
            } else {
                stack[top] = n.at;
                stack[top + 1] = i as u32 + 1;
                top += 2;
            }
        }
    }

    /// 從 `from` 直直到 `to`，第一個擋住的地方（0～1）和那個三角形
    pub fn ray(&self, from: V3, to: V3) -> Option<(f64, &Tri)> {
        if self.nodes.is_empty() {
            return None;
        }
        let way = to - from;
        let mut best: Option<(f64, &Tri)> = None;
        let mut stack = [0u32; 48];
        let mut top = 1;
        while top > 0 {
            top -= 1;
            let i = stack[top] as usize;
            let n = &self.nodes[i];
            if !crosses_box(n, from, way, best.map_or(1.0, |b| b.0)) {
                continue;
            }
            if n.count > 0 {
                for t in &self.tris[n.at as usize..(n.at + n.count) as usize] {
                    if let Some(k) = t.cut(from, way)
                        && best.is_none_or(|b| k < b.0)
                    {
                        best = Some((k, t));
                    }
                }
            } else {
                stack[top] = n.at;
                stack[top + 1] = i as u32 + 1;
                top += 2;
            }
        }
        best
    }
}

fn crosses_box(n: &Node, from: V3, way: V3, far: f64) -> bool {
    let (mut near, mut far) = (0.0f64, far);
    for (o, d, lo, hi) in
        [(from.x, way.x, n.lo.x, n.hi.x), (from.y, way.y, n.lo.y, n.hi.y), (from.z, way.z, n.lo.z, n.hi.z)]
    {
        if d.abs() < 1e-12 {
            if o < lo || o > hi {
                return false;
            }
            continue;
        }
        let (a, b) = ((lo - o) / d, (hi - o) / d);
        near = near.max(a.min(b));
        far = far.min(a.max(b));
    }
    near <= far
}

/// 哪些邊是稜角：凸的、或只有一個面的邊。不算稜角、但還是往外折一點點的，記下折了多少
fn mark_edges(tris: &mut [Tri], faces: &[[u32; 3]]) {
    let mut edges: Vec<(u32, u32, u32, u8)> = Vec::with_capacity(faces.len() * 3);
    for (i, f) in faces.iter().enumerate() {
        for k in 0..3u8 {
            let (a, b) = (f[k as usize], f[(k as usize + 1) % 3]);
            edges.push((a.min(b), a.max(b), i as u32, k));
        }
    }
    edges.sort_unstable();
    let corners = faces.iter().flatten().max().map_or(0, |&i| i as usize + 1);
    let mut folds = vec![0.0f64; corners];
    let mut i = 0;
    while i < edges.len() {
        let mut j = i + 1;
        while j < edges.len() && (edges[j].0, edges[j].1) == (edges[i].0, edges[i].1) {
            j += 1;
        }
        let group = &edges[i..j];
        for &(_, _, face, k) in group {
            let t = tris[face as usize];
            let corner = [t.a, t.b, t.c][k as usize];
            // 旁邊那一面的另一個角比這一面高（凹）或一樣高（平）就不是稜角
            let mut fold = f64::MAX;
            for &(_, _, other, ok) in group {
                if other == face {
                    continue;
                }
                let o = tris[other as usize];
                let tip = [o.c, o.a, o.b][ok as usize] - corner;
                let (high, along) = (t.n.dot(tip), t.n.dot(o.n));
                if high <= -FLAT * tip.len() || along <= -0.999 {
                    continue;
                }
                let bent = if high >= 0.0 { 0.0 } else { t.n.cross(o.n).len() / along.max(1e-9) };
                if bent <= BENT {
                    fold = fold.min(bent);
                }
            }
            if fold == f64::MAX {
                tris[face as usize].sharp |= 1 << k;
            } else {
                for v in [group[0].0, group[0].1] {
                    folds[v as usize] = folds[v as usize].max(fold);
                }
            }
        }
        i = j;
    }
    for (t, f) in tris.iter_mut().zip(faces) {
        t.fold = f.iter().map(|&v| folds[v as usize]).fold(0.0, f64::max);
    }
}

fn build(tris: &[Tri], order: &mut [u32], from: u32, nodes: &mut Vec<Node>) {
    let huge = v3(f64::MAX, f64::MAX, f64::MAX);
    let (mut lo, mut hi) = (huge, -huge);
    let (mut clo, mut chi) = (huge, -huge);
    let middle = |i: u32| {
        let t = &tris[i as usize];
        t.a + t.b + t.c
    };
    for &i in order.iter() {
        let t = &tris[i as usize];
        lo = lo.min(t.a).min(t.b).min(t.c);
        hi = hi.max(t.a).max(t.b).max(t.c);
        clo = clo.min(middle(i));
        chi = chi.max(middle(i));
    }
    let here = nodes.len();
    nodes.push(Node { lo, hi, at: from, count: order.len() as u32 });
    if order.len() <= LEAF {
        return;
    }
    let size = chi - clo;
    let key = |i: u32| {
        let m = middle(i);
        if size.x >= size.y && size.x >= size.z {
            m.x
        } else if size.z >= size.y {
            m.z
        } else {
            m.y
        }
    };
    order.sort_unstable_by(|&a, &b| key(a).total_cmp(&key(b)).then(a.cmp(&b)));
    let half = order.len() / 2;
    let (left, right) = order.split_at_mut(half);
    build(tris, left, from, nodes);
    nodes[here].at = nodes.len() as u32;
    nodes[here].count = 0;
    build(tris, right, from + half as u32, nodes);
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 兩個三角形拼的地板，加一面朝 -x 的牆
    fn corner() -> Mesh {
        let p = [
            v3(0.0, 0.0, 0.0),
            v3(4.0, 0.0, 0.0),
            v3(4.0, 0.0, 4.0),
            v3(0.0, 0.0, 4.0),
            v3(4.0, 1.0, 0.0),
            v3(4.0, 1.0, 4.0),
        ];
        Mesh::new(&p, &[[0, 2, 1], [0, 3, 2], [1, 2, 5], [1, 5, 4]], &[0, 0, 1, 1])
    }

    fn touches(m: &Mesh, p: V3) -> Vec<Touch> {
        let r = v3(0.1, 0.1, 0.1);
        let mut out = Vec::new();
        m.near(p - r, p + r, |t| out.extend(t.touch(p, 0.1)));
        out
    }

    #[test]
    fn floors_point_up_and_seams_do_not_trip() {
        let m = corner();
        // 正好在兩個三角形的接縫上：只有往上推，不會有斜的方向
        for t in touches(&m, v3(2.0, 0.08, 2.0)) {
            assert!((t.n - v3(0.0, 1.0, 0.0)).len() < 1e-12 && (t.gap - 0.08).abs() < 1e-12);
        }
        assert!(!touches(&m, v3(2.0, 0.08, 2.0)).is_empty());
        // 牆角：地板往上、牆往 -x
        let hit = touches(&m, v3(3.95, 0.05, 1.0));
        assert!(hit.iter().any(|t| t.n.y > 0.999) && hit.iter().any(|t| t.n.x < -0.999));
        assert!(hit.iter().all(|t| t.n.y > 0.999 || t.n.x < -0.999), "凹的邊不能有斜的方向：{hit:?}");
    }

    #[test]
    fn a_ridge_too_slight_to_see_still_holds_the_ball() {
        // 兩長條中間往外折一點點：球心在折線正上方的那一小段，兩片都碰得到或都碰不到
        for bend in [0.001, 0.008, 0.03, 0.07, 0.2] {
            for wide in [0.1, 1.5] {
                let down = -wide * bend;
                let p = [
                    v3(0.0, 0.0, 0.0),
                    v3(0.0, 0.0, 4.0),
                    v3(-wide, down, 0.0),
                    v3(-wide, down, 4.0),
                    v3(wide, down, 0.0),
                    v3(wide, down, 4.0),
                ];
                let m = Mesh::new(&p, &[[2, 3, 1], [2, 1, 0], [0, 1, 5], [0, 5, 4]], &[0; 4]);
                for i in -20..=20 {
                    let x = f64::from(i) * 0.001;
                    for z in [0.5, 1.3, 2.0, 3.7] {
                        let hit = touches(&m, v3(x, 0.095, z));
                        assert!(
                            hit.iter().any(|t| t.n.y > 0.97 && t.gap < 0.0985),
                            "折 {bend}、寬 {wide}、x={x}：{hit:?}"
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn open_edges_push_outward() {
        let m = corner();
        // 地板外緣的外面一點點：用邊的方向推開
        let hit = touches(&m, v3(-0.03, 0.05, 2.0));
        assert_eq!(hit.len(), 1);
        assert!(hit[0].n.x < 0.0 && hit[0].n.y > 0.0);
    }

    #[test]
    fn rays_stop_at_the_first_wall() {
        let m = corner();
        let (k, t) = m.ray(v3(1.0, 0.5, 2.0), v3(6.0, 0.5, 2.0)).unwrap();
        assert!((k - 0.6).abs() < 1e-12 && t.mat == 1);
        assert!(m.ray(v3(1.0, 0.5, 2.0), v3(3.0, 0.5, 2.0)).is_none());
    }

    #[test]
    fn the_tree_finds_everything_a_full_scan_finds() {
        // 起伏的地形：樹狀查詢和一個一個找要一樣
        let n = 24u32;
        let mut p = Vec::new();
        for z in 0..=n {
            for x in 0..=n {
                p.push(v3(f64::from(x) * 0.3, f64::from((x * 7 + z * 13) % 5) * 0.08, f64::from(z) * 0.3));
            }
        }
        let mut f = Vec::new();
        for z in 0..n {
            for x in 0..n {
                let i = z * (n + 1) + x;
                f.push([i, i + n + 1, i + 1]);
                f.push([i + 1, i + n + 1, i + n + 2]);
            }
        }
        let m = Mesh::new(&p, &f, &vec![0; f.len()]);
        assert_eq!(m.tris.len(), f.len());
        for i in 0..200 {
            let q = v3(f64::from(i * 37 % 71) * 0.1, 0.15, f64::from(i * 53 % 71) * 0.1);
            let mut found = touches(&m, q).len();
            for t in &m.tris {
                found -= usize::from(t.touch(q, 0.1).is_some());
            }
            assert_eq!(found, 0);
        }
    }
}
