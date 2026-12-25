//! 地圖：Blender 做好匯出的碰撞檔（`golf/maps/*.bin`），跟前端的 `maps/<名字>/course.bin` 是同一份。

use std::sync::{Arc, OnceLock};

use golf::{Course, Hole};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum MapId {
    Frost,
    Lantern,
    Pirate,
    Toys,
}

pub struct Map {
    pub name: &'static str,
    pub holes: Vec<Arc<Hole>>,
    /// 物理程式加上這張地圖檔的指紋，瀏覽器的不一樣就要重新整理
    pub stamp: u32,
}

impl MapId {
    #[cfg(test)]
    pub const ALL: [Self; 4] = [Self::Frost, Self::Lantern, Self::Pirate, Self::Toys];

    fn source(self) -> (&'static str, &'static [u8]) {
        match self {
            Self::Frost => ("霜嶺村", include_bytes!("../../golf/maps/frost.bin")),
            Self::Lantern => ("燈籠山城", include_bytes!("../../golf/maps/lantern.bin")),
            Self::Pirate => ("海盜灣", include_bytes!("../../golf/maps/pirate.bin")),
            Self::Toys => ("玩具房", include_bytes!("../../golf/maps/toys.bin")),
        }
    }

    pub fn map(self) -> &'static Map {
        static LOADED: [OnceLock<Map>; 4] = [const { OnceLock::new() }; 4];
        LOADED[self as usize].get_or_init(|| {
            let (name, file) = self.source();
            let holes = Course::parse(file).expect("地圖檔壞了").holes.into_iter().map(Arc::new).collect();
            Map { name, holes, stamp: golf::stamp(file) }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 前端用的是同一份地圖檔，wasm 也是同一版物理編的
    #[test]
    fn the_browser_has_the_same_files() {
        let front = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../frontend/src/games/minigolf");
        for id in MapId::ALL {
            let name = serde_json::to_value(id).unwrap();
            let path = front.join("maps").join(name.as_str().unwrap()).join("course.bin");
            assert!(std::fs::read(&path).unwrap() == id.source().1, "{} 跟後端的不一樣", path.display());
        }
        // 指紋在 wasm 裡是一個 i32 常數（LEB128）
        let mut n = i64::from(golf::VERSION.cast_signed());
        let mut code = Vec::new();
        loop {
            let byte = (n & 0x7f) as u8;
            n >>= 7;
            if (n == 0 && byte & 0x40 == 0) || (n == -1 && byte & 0x40 != 0) {
                code.push(byte);
                break;
            }
            code.push(byte | 0x80);
        }
        let wasm = std::fs::read(front.join("golf.wasm")).unwrap();
        assert!(wasm.windows(code.len()).any(|w| w == code), "golf.wasm 是舊的：跑一次 backend/golf/build-wasm.sh");
    }

    #[test]
    fn every_hole_makes_sense() {
        for id in MapId::ALL {
            let map = id.map();
            for h in &map.holes {
                assert!(!h.name.is_empty() && (2..=5).contains(&h.par), "{} {}", map.name, h.name);
                assert!((h.guide[0] - h.tee).len() < 0.6, "{} 的路線沒有從發球點開始", h.name);
                assert!((h.guide[h.guide.len() - 1] - h.cup).len() < 0.6, "{} 的路線沒有到洞口", h.name);
            }
        }
    }
}
