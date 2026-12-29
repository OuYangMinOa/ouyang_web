//! 表面：每一種滾起來多快停、撞上去彈多高。編號和 `frontend/scripts/golf/course.py` 的 `SURFACES` 一樣。

#[derive(Clone, Copy, Debug)]
pub struct Surface {
    /// 滾動時固定減速多少（公尺／秒²）；斜坡的拉力小於這個就停得住
    pub roll: f64,
    /// 越快減越多的那一份（每秒）
    pub drag: f64,
    /// 撞上去彈回來幾成
    pub bounce: f64,
    /// 碰到就至少彈這麼快（彈簧柱）；0 是不會
    pub kick: f64,
}

const fn s(roll: f64, drag: f64, bounce: f64, kick: f64) -> Surface {
    Surface { roll, drag, bounce, kick }
}

pub const TURF: u8 = 0;
pub const ICE: u8 = 1;
pub const DEEP: u8 = 2;
pub const WOOD: u8 = 3;
pub const STONE: u8 = 4;
pub const CURB: u8 = 5;
pub const RAIL: u8 = 6;
pub const SPRING: u8 = 7;
pub const METAL: u8 = 8;
pub const ROUGH: u8 = 9;
pub const WATER: u8 = 10;
pub const OUT: u8 = 11;
pub const CUP: u8 = 12;
pub const KEY: u8 = 13;
pub const LAKE: u8 = 14;
pub const RICE: u8 = 15;

pub const SURFACES: [Surface; 16] = [
    // 草皮
    s(0.95, 0.21, 0.34, 0.0),
    // 冰
    s(0.13, 0.035, 0.24, 0.0),
    // 沙坑、厚雪：陷進去
    s(4.6, 1.9, 0.04, 0.0),
    // 木頭路面
    s(0.62, 0.13, 0.42, 0.0),
    // 石板路面
    s(0.72, 0.15, 0.45, 0.0),
    // 石頭的邊牆
    s(0.72, 0.15, 0.74, 0.0),
    // 木頭的邊牆
    s(0.62, 0.13, 0.68, 0.0),
    // 彈簧柱、橡皮
    s(0.6, 0.12, 0.9, 6.2),
    // 金屬
    s(0.4, 0.08, 0.66, 0.0),
    // 長草
    s(2.4, 0.75, 0.18, 0.0),
    // 水：碰到就沉下去
    s(0.0, 0.0, 0.0, 0.0),
    // 場外的地
    s(2.2, 0.7, 0.3, 0.0),
    // 洞裡面
    s(3.0, 1.5, 0.2, 0.0),
    // 木琴的琴鍵：一碰就彈起來
    s(0.6, 0.12, 0.72, 3.5),
    // 打水漂的湖面：夠快、夠平就跳起來，不然沉下去（`sim.rs`）
    s(0.0, 0.0, 0.0, 0.0),
    // 稻田：這是割過以後的樣子，割的時候另外花力氣（`course::Crop`）
    s(1.0, 0.2, 0.22, 0.0),
];

pub fn surface(mat: u8) -> &'static Surface {
    &SURFACES[(mat as usize).min(SURFACES.len() - 1)]
}
