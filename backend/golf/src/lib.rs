//! 迷你高爾夫的物理，伺服器和瀏覽器（wasm）跑同一份。
//!
//! 每秒固定算 240 步（`sim::HZ`），只用加減乘除和開根號，所以同樣的輸入在哪裡算都得到一模一樣的結果。
//! 連線時只要送「誰在第幾步、往哪、多大力」，每個人就能自己算出同一個畫面。
//!
//! - `math`：向量、三角函數、旋轉
//! - `mesh`：三角網格的碰撞
//! - `surface`：草皮、冰、石牆…滾起來和彈起來的樣子
//! - `course`：地圖檔、會動的機關、加速帶和水管、球碰到會有反應的開關
//! - `sim`：球怎麼滾、進洞、掉水裡，加上倒帶重算
//! - `wasm`：給瀏覽器呼叫的函式

pub mod course;
pub mod math;
pub mod mesh;
pub mod sim;
pub mod surface;
#[cfg(target_arch = "wasm32")]
mod wasm;

/// 加進指紋（FNV-1a）。跳過 `\r`：Windows 抓下來的程式碼換行可能不一樣
const fn mix(mut h: u32, bytes: &[u8], text: bool) -> u32 {
    let mut i = 0;
    while i < bytes.len() {
        if !(text && bytes[i] == b'\r') {
            h = (h ^ bytes[i] as u32).wrapping_mul(0x0100_0193);
        }
        i += 1;
    }
    h
}

/// 物理程式的指紋：瀏覽器的 wasm 和伺服器不是同一版的話，兩邊算出來的結果會不一樣
pub const VERSION: u32 = {
    let h = mix(0x811c_9dc5, include_bytes!("math.rs"), true);
    let h = mix(h, include_bytes!("mesh.rs"), true);
    let h = mix(h, include_bytes!("surface.rs"), true);
    let h = mix(h, include_bytes!("course.rs"), true);
    mix(h, include_bytes!("sim.rs"), true)
};

/// 物理加上某一張地圖檔的指紋
pub fn stamp(file: &[u8]) -> u32 {
    mix(VERSION, file, false)
}

pub use course::{Course, Hole, Lit, Scene};
pub use math::{V3, v3};
pub use sim::{Ball, Phase, Shot, Sim};
