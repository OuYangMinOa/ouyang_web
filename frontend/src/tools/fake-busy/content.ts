import { createRng, freshSeed } from '../kit/random'

/** 駭客打字用的程式碼：遠看很專業，近看是另一回事 */
export const CODE = `// 核心模組。這段誰寫的？為什麼會動？沒有人知道，所以不要碰
use company::{Budget, Deadline, Meeting, Overtime};
use std::time::Duration;

/// 把「很急」轉換成真正的優先順序
pub fn triage(request: &Request) -> Priority {
    match request.tone() {
        Tone::VeryUrgent if request.sender().is_boss() => Priority::P0,
        Tone::VeryUrgent => Priority::P3, // 大家都說很急
        Tone::WhenYouHaveTime => Priority::P1, // 這個才是真的急
        Tone::JustASmallChange => Priority::Never,
        _ => Priority::Someday,
    }
}

pub struct Employee {
    energy: u8,
    coffee: Vec<Cup>,
    unread: usize,
    resume_updated_at: Option<DateTime>,
}

impl Employee {
    pub async fn work(&mut self) -> Result<Output, BurnOut> {
        while self.energy > 0 {
            if let Some(meeting) = Meeting::next().await {
                self.energy = self.energy.saturating_sub(meeting.useless_minutes());
                continue; // 今天又沒寫到程式
            }
            if self.coffee.is_empty() {
                self.coffee.push(Cup::brew(Bean::Cheap).await?);
            }
            let bug = self.reproduce("在我的電腦上是好的").await?;
            bug.fix_by(|code| code.add_sleep(Duration::from_millis(300)));
        }
        Err(BurnOut::Friday)
    }

    /// 估時間：憑感覺，再乘以三
    pub fn estimate(&self, task: &Task) -> Duration {
        let feeling = Duration::from_secs(60 * 60 * task.lines_visible() as u64);
        feeling * 3 // 這個 3 是業界標準
    }
}

async fn deploy(version: &str) -> Result<(), Rollback> {
    assert!(!today().is_friday(), "星期五不要部署");
    let snapshot = database::backup().await?;
    info!("部署 {version}，雙手合十");
    pray(Deity::ServerRoom, Snack::GreenKuaiKuai).await;

    for region in Region::all() {
        region.rollout(version).with_retry(5).await.map_err(|e| {
            error!("{region} 失敗：{e}，但是重開就好了");
            Rollback::to(&snapshot)
        })?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_works() {
        // 之前這裡有真的測試，後來它一直失敗，就把它改成這樣
        assert!(true);
    }

    #[tokio::test]
    async fn boss_is_happy() {
        let boss = Boss::mock().with_mood(Mood::Unknown);
        let report = Report::generate(Charts::GoingUp);
        assert_eq!(boss.read(&report).await, Reaction::ThumbsUp);
    }
}

fn main() {
    let mut me = Employee::new().with_smile(true);
    loop {
        match me.work().now_or_later() {
            Ok(output) => output.present_as("團隊努力的成果"),
            Err(_) => me.recharge(Weekend::next()),
        }
        if clock::now() >= clock::OFF_WORK {
            break; // 這行最重要
        }
    }
}

`

const PACKAGES = [
  'core-runtime', 'net-proto', 'tokenizer', 'quantum-align', 'matrix-solver', 'crypto-primitives', 'layout-engine', 'edge-router',
  'cache-invalidator', 'legacy-bridge', 'schema-registry', 'event-bus', 'graph-planner', 'vector-index', 'async-scheduler',
  'telemetry', 'feature-flags', 'i18n-tables', 'billing-core', 'session-store', 'render-pipeline', 'job-orchestrator',
]
const FILES = ['handler', 'resolver', 'pipeline', 'context', 'adapter', 'worker', 'manifest', 'reducer', 'allocator', 'visitor', 'snapshot', 'middleware']
const WARNINGS = [
  '這個變數從來沒用過，但是拿掉會壞',
  '函式長達 842 行，建議請假',
  '偵測到 TODO：2019 年之前改掉',
  '註解與程式碼不符，已選擇相信註解',
  '此處有魔術數字 42，來源不明',
  '循環相依：A 等 B，B 等 A，大家都在等',
  '重複的程式碼共 17 處，最後一處有改到',
]

export type LogLine = { id: number; kind: 'ok' | 'info' | 'warn' | 'dim' | 'bar'; text: string }

/** 一行一行、永遠不會結束的建置紀錄 */
export function logSource() {
  const rng = createRng(freshSeed())
  let id = 0
  let step = 1
  const steps = 1800 + rng.int(4000)
  const line = (kind: LogLine['kind'], text: string): LogLine => ({ id: id++, kind, text })
  return (): LogLine => {
    step = step >= steps - 3 ? Math.floor(steps * 0.4) : step + 1 + rng.int(3)
    const pkg = rng.pick(PACKAGES)
    const roll = rng.next()
    if (roll < 0.06) return line('warn', `警告 ${pkg}/src/${rng.pick(FILES)}.rs:${1 + rng.int(900)}  ${rng.pick(WARNINGS)}`)
    if (roll < 0.14) {
      const done = 4 + rng.int(26)
      return line('bar', `連結中 [${'█'.repeat(done)}${'░'.repeat(30 - done)}] ${Math.round((done / 30) * 100)}%  ${pkg}`)
    }
    if (roll < 0.3) return line('dim', `    雜湊 ${Array.from({ length: 4 }, () => rng.int(0xffffffff).toString(16).padStart(8, '0')).join('')}`)
    if (roll < 0.42) return line('info', `測試 ${pkg}::${rng.pick(FILES)}_${rng.int(90)} … 通過（${1 + rng.int(480)}ms）`)
    return line('ok', `[${step}/${steps}] 編譯 ${pkg} v${rng.int(4)}.${rng.int(30)}.${rng.int(12)}  ${rng.pick(FILES)}.${rng.pick(['rs', 'ts', 'cpp', 'go'])}`)
  }
}

export const UPDATE_NOTES = [
  '請不要關閉電源',
  '這可能需要一點時間，或是很多時間',
  '正在搬移位元組，請小心腳邊',
  '正在把舊的錯誤換成新的錯誤',
  '正在詢問其他電腦的意見',
  '正在尋找上次放在這裡的檔案',
  '快好了（我們每次都這樣說）',
  '正在重新整理電線',
  '正在說服最後一個檔案',
  '您可以先去倒杯水',
]

const COPY_NAMES = [
  '最終版.docx', '最終版_修改.docx', '最終版_真的最終.docx', '最終版_真的最終_給老闆.docx', '會議記錄(1).pdf', '新增資料夾(27)',
  '報價單_v18.xlsx', '不要刪.zip', '未命名.psd', 'IMG_8842.HEIC', '備份的備份', 'node_modules', '客戶說改回第一版.ai', '2019 尾牙照片',
]
export const copyName = (n: number) => COPY_NAMES[n % COPY_NAMES.length]

/** 剩餘時間永遠不準 */
export const COPY_ETA = ['剩餘約 5 秒', '剩餘約 3 分鐘', '剩餘約 2 天', '剩餘約 12 秒', '正在計算剩餘時間…', '剩餘約 1 小時', '剩餘約 40 秒', '剩餘約 7 年', '即將完成', '剩餘約 25 分鐘']
