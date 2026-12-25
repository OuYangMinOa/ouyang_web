//! 向量和三角函數。只用加減乘除和開根號（IEEE 754 規定要算到最準的那幾種），
//! 所以 x86-64 和 wasm 算出來每一個位元都一樣；標準函式庫的 `sin`／`cos` 各平台不同，不能用。

use std::ops::{Add, AddAssign, Mul, Neg, Sub, SubAssign};

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct V3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

pub const fn v3(x: f64, y: f64, z: f64) -> V3 {
    V3 { x, y, z }
}

impl V3 {
    pub const ZERO: V3 = v3(0.0, 0.0, 0.0);

    pub fn dot(self, o: V3) -> f64 {
        self.x * o.x + self.y * o.y + self.z * o.z
    }

    pub fn cross(self, o: V3) -> V3 {
        v3(self.y * o.z - self.z * o.y, self.z * o.x - self.x * o.z, self.x * o.y - self.y * o.x)
    }

    pub fn len2(self) -> f64 {
        self.dot(self)
    }

    pub fn len(self) -> f64 {
        self.len2().sqrt()
    }

    /// 單位向量；太短的話回傳 0
    pub fn unit(self) -> V3 {
        let l = self.len();
        if l > 1e-12 { self * (1.0 / l) } else { V3::ZERO }
    }

    pub fn min(self, o: V3) -> V3 {
        v3(self.x.min(o.x), self.y.min(o.y), self.z.min(o.z))
    }

    pub fn max(self, o: V3) -> V3 {
        v3(self.x.max(o.x), self.y.max(o.y), self.z.max(o.z))
    }

    /// 只看水平距離（Y 朝上）
    pub fn flat(self) -> f64 {
        (self.x * self.x + self.z * self.z).sqrt()
    }

    pub fn lerp(self, o: V3, t: f64) -> V3 {
        self + (o - self) * t
    }

    pub fn finite(self) -> bool {
        self.x.is_finite() && self.y.is_finite() && self.z.is_finite()
    }
}

impl Add for V3 {
    type Output = V3;
    fn add(self, o: V3) -> V3 {
        v3(self.x + o.x, self.y + o.y, self.z + o.z)
    }
}

impl Sub for V3 {
    type Output = V3;
    fn sub(self, o: V3) -> V3 {
        v3(self.x - o.x, self.y - o.y, self.z - o.z)
    }
}

impl Mul<f64> for V3 {
    type Output = V3;
    fn mul(self, k: f64) -> V3 {
        v3(self.x * k, self.y * k, self.z * k)
    }
}

impl Neg for V3 {
    type Output = V3;
    fn neg(self) -> V3 {
        v3(-self.x, -self.y, -self.z)
    }
}

impl AddAssign for V3 {
    fn add_assign(&mut self, o: V3) {
        *self = *self + o;
    }
}

impl SubAssign for V3 {
    fn sub_assign(&mut self, o: V3) {
        *self = *self - o;
    }
}

pub const TAU: f64 = std::f64::consts::TAU;
const QUARTER: f64 = std::f64::consts::FRAC_PI_2;

/// (sin, cos)，誤差大約 1e-14。角度先收進 ±45 度，再用泰勒級數
pub fn sincos(a: f64) -> (f64, f64) {
    let k = (a / QUARTER + 0.5).floor();
    let x = a - k * QUARTER;
    let x2 = x * x;
    let s = x
        * (1.0
            + x2 * (-1.0 / 6.0
                + x2 * (1.0 / 120.0
                    + x2 * (-1.0 / 5040.0
                        + x2 * (1.0 / 362_880.0 + x2 * (-1.0 / 39_916_800.0 + x2 * (1.0 / 6_227_020_800.0)))))));
    let c = 1.0
        + x2 * (-0.5
            + x2 * (1.0 / 24.0
                + x2 * (-1.0 / 720.0
                    + x2 * (1.0 / 40_320.0 + x2 * (-1.0 / 3_628_800.0 + x2 * (1.0 / 479_001_600.0))))));
    // k 除以 4 的餘數（負的也要對）
    match (k - (k / 4.0).floor() * 4.0) as i32 {
        0 => (s, c),
        1 => (c, -s),
        2 => (-s, -c),
        _ => (-c, s),
    }
}

/// 旋轉（三個基底向量，單位正交）
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Turn {
    pub x: V3,
    pub y: V3,
    pub z: V3,
}

impl Turn {
    pub const NONE: Turn = Turn { x: v3(1.0, 0.0, 0.0), y: v3(0.0, 1.0, 0.0), z: v3(0.0, 0.0, 1.0) };

    /// 繞 `axis`（單位向量）轉 `angle` 弧度
    pub fn about(axis: V3, angle: f64) -> Turn {
        let (s, c) = sincos(angle);
        let k = 1.0 - c;
        let V3 { x, y, z } = axis;
        Turn {
            x: v3(c + x * x * k, y * x * k + z * s, z * x * k - y * s),
            y: v3(x * y * k - z * s, c + y * y * k, z * y * k + x * s),
            z: v3(x * z * k + y * s, y * z * k - x * s, c + z * z * k),
        }
    }

    /// 區域座標 → 世界座標
    pub fn apply(&self, v: V3) -> V3 {
        self.x * v.x + self.y * v.y + self.z * v.z
    }

    /// 世界座標 → 區域座標
    pub fn undo(&self, v: V3) -> V3 {
        v3(self.x.dot(v), self.y.dot(v), self.z.dot(v))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sincos_is_close_to_the_real_thing() {
        for i in -20_000..20_000 {
            let a = f64::from(i) * 0.05;
            let (s, c) = sincos(a);
            assert!((s - a.sin()).abs() < 1e-11 && (c - a.cos()).abs() < 1e-11, "{a}: {s} {c}");
        }
    }

    #[test]
    fn turning_and_undoing_gets_back() {
        let t = Turn::about(v3(1.0, 2.0, -0.5).unit(), 1.234);
        let v = v3(0.3, -4.0, 2.0);
        assert!((t.undo(t.apply(v)) - v).len() < 1e-12);
        // 右手定則：繞 Y 轉 90 度，X 轉到 -Z
        let q = Turn::about(v3(0.0, 1.0, 0.0), QUARTER).apply(v3(1.0, 0.0, 0.0));
        assert!((q - v3(0.0, 0.0, -1.0)).len() < 1e-12);
    }
}
