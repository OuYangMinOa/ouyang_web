//! 地圖：Blender 做好匯出的碰撞檔（`golf/maps/*.bin`），跟前端的 `maps/<名字>/course.bin` 是同一份。
//! 一張地圖有兩個檔案：前半場九洞，和比較難的後半場（另一個地方）。

use std::sync::{Arc, OnceLock};

use golf::{Course, Hole};
use serde::{Deserialize, Serialize};

/// 前半場幾洞，第 10 洞開始是後半場（前端的 `types.ts` 也有）
pub const FRONT: usize = 9;

/// 第 `hole` 洞（從 0 算）在前半場（0）還是後半場（1）
pub const fn half(hole: usize) -> usize {
    (hole >= FRONT) as usize
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum MapId {
    Frost,
    Lantern,
    Pirate,
    Toys,
    Park,
    Moon,
    Taiwan,
}

pub struct Map {
    pub name: &'static str,
    pub holes: Vec<Arc<Hole>>,
    /// 前後半場各自的指紋（物理程式加上地圖檔），瀏覽器的不一樣就要重新整理
    pub stamps: [u32; 2],
}

/// 地圖檔：（名字, 內容）
type File = (&'static str, &'static [u8]);

macro_rules! file {
    ($name:literal) => {
        ($name, include_bytes!(concat!("../../golf/maps/", $name, ".bin")))
    };
}

impl MapId {
    #[cfg(test)]
    pub const ALL: [Self; 7] = [Self::Frost, Self::Lantern, Self::Pirate, Self::Toys, Self::Park, Self::Moon, Self::Taiwan];

    fn source(self) -> (&'static str, [File; 2]) {
        match self {
            Self::Frost => ("霜嶺村", [file!("frost"), file!("aurora")]),
            Self::Lantern => ("燈籠山城", [file!("lantern"), file!("terrace")]),
            Self::Pirate => ("海盜灣", [file!("pirate"), file!("volcano")]),
            Self::Toys => ("玩具房", [file!("toys"), file!("kitchen")]),
            Self::Park => ("遊樂園", [file!("park"), file!("manor")]),
            Self::Moon => ("月球基地", [file!("moon"), file!("abyss")]),
            Self::Taiwan => ("環島", [file!("taiwan"), file!("islets")]),
        }
    }

    pub fn map(self) -> &'static Map {
        static LOADED: [OnceLock<Map>; 7] = [const { OnceLock::new() }; 7];
        LOADED[self as usize].get_or_init(|| {
            let (name, files) = self.source();
            let holes = files.iter().flat_map(|(_, file)| Course::parse(file).expect("地圖檔壞了").holes);
            Map { name, holes: holes.map(Arc::new).collect(), stamps: files.map(|(_, file)| golf::stamp(file)) }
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
            for (name, file) in id.source().1 {
                let path = front.join("maps").join(name).join("course.bin");
                assert!(std::fs::read(&path).unwrap() == file, "{} 跟後端的不一樣", path.display());
            }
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
            assert_eq!(Course::parse(id.source().1[0].1).unwrap().holes.len(), FRONT, "{} 的前半場", map.name);
            assert_eq!(map.holes.len(), FRONT + usize::from(crate::minigolf::BACK), "{} 的後半場", map.name);
            for h in &map.holes {
                assert!(!h.name.is_empty() && (2..=5).contains(&h.par), "{} {}", map.name, h.name);
                assert!((h.guide[0] - h.tee).len() < 0.6, "{} 的路線沒有從發球點開始", h.name);
                assert!((h.guide[h.guide.len() - 1] - h.cup).len() < 0.6, "{} 的路線沒有到洞口", h.name);
            }
        }
    }
}
