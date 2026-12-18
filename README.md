# HP Combat BGM（血量戰鬥配樂）

適用：Foundry VTT v13（測試目標 13.351）＋ dnd5e 5.3.3

## 安裝
把整個 `hp-combat-bgm` 資料夾複製到 Foundry 使用者資料夾的 `Data/modules/` 底下
（預設：`%LOCALAPPDATA%/FoundryVTT/Data/modules/hp-combat-bgm`），重啟 Foundry，在世界中啟用模組。

## 使用
1. 在「播放清單」中準備好各階段的 BGM。
2. 建立戰鬥、加入戰鬥者。
3. 在戰鬥追蹤器中**右鍵**目標生物 →「設為 BGM 追蹤目標」。
4. 設定各階段：「血量 ≤ X% → 某首音軌」。
   - 選取規則：播放「門檻 ≥ 目前血量%」中門檻最低的那首。
   - 例：100 / 50 / 25 → 血量 60% 播 100 那首，40% 播 50 那首，10% 播 25 那首。
   - 可加一階 `0%` 作為擊倒/勝利音樂。
5. 按「開始戰鬥」後自動播放，血量變化時自動切歌。
6. 刪除（結束）戰鬥時停止戰鬥 BGM，並恢復戰鬥前的音樂（可在設定關閉）。

右鍵目標 →「清除 BGM 追蹤」可取消。被追蹤的戰鬥者名稱旁會顯示 🎵 圖示。

## 模組設定
- 血量屬性路徑（預設 `system.attributes.hp.value` / `system.attributes.hp.effectiveMax`）
- 自動將 BGM 設為循環播放
- 開始時停止其他音樂 / 結束後恢復

## 其他
- 每個生物（原型角色）會記住上次的配樂設定，下次指定時自動帶入。
- 只有一位作用中 GM 負責切歌；所有玩家透過 Foundry 播放清單同步聽到。
- 巨集 API：`game.modules.get("hp-combat-bgm").api.configure(combat, combatantId)`
