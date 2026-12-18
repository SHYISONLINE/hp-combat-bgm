/**
 * HP Combat BGM — FVTT v13 / dnd5e 5.x
 * 在戰鬥追蹤器中右鍵某個戰鬥者 →「設為 BGM 追蹤目標」，
 * 設定「血量 ≤ X% 時播放哪首歌」，戰鬥開始後會依該生物血量自動切歌。
 */
const MOD = "hp-combat-bgm";
const { getProperty } = foundry.utils;

/* -------------------------------------------- */
/*  設定                                         */
/* -------------------------------------------- */

Hooks.once("init", () => {
  game.settings.register(MOD, "hpValuePath", {
    name: "目前血量屬性路徑",
    hint: "dnd5e 預設為 system.attributes.hp.value",
    scope: "world", config: true, type: String,
    default: "system.attributes.hp.value"
  });
  game.settings.register(MOD, "hpMaxPath", {
    name: "最大血量屬性路徑",
    hint: "dnd5e 預設為 system.attributes.hp.effectiveMax（含暫時最大值調整）",
    scope: "world", config: true, type: String,
    default: "system.attributes.hp.effectiveMax"
  });
  game.settings.register(MOD, "forceLoop", {
    name: "自動將 BGM 設為循環播放",
    hint: "切到某首歌時，若該音軌未開啟「循環」會自動開啟，避免播完後跳到清單下一首。",
    scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register(MOD, "stopOtherMusic", {
    name: "開始戰鬥 BGM 時停止其他正在播放的音樂",
    scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register(MOD, "restoreMusic", {
    name: "戰鬥結束後恢復原本的音樂",
    hint: "刪除（結束）戰鬥時，停止戰鬥 BGM 並重新播放戰鬥前的音樂。",
    scope: "world", config: true, type: Boolean, default: true
  });
  // 上次使用的階段設定，作為新目標的預設值
  game.settings.register(MOD, "lastTiers", {
    scope: "world", config: false, type: Array, default: []
  });
});

Hooks.once("ready", () => {
  game.modules.get(MOD).api = { configure: openConfig, configureSelected, clear: clearTarget, evaluate: queueEvaluate };
});

/* -------------------------------------------- */
/*  工具函式                                     */
/* -------------------------------------------- */

/** 只讓一個 GM 客戶端負責切歌，避免重複播放 */
const isResponsibleGM = () => !!game.users.activeGM?.isSelf;

/** 序列化非同步工作，避免短時間多次扣血造成重複切歌 */
let queue = Promise.resolve();
function enqueue(fn) {
  queue = queue.then(fn).catch(err => console.error(`${MOD} |`, err));
  return queue;
}

function hpPercent(actor) {
  if (!actor) return null;
  const value = Number(getProperty(actor, game.settings.get(MOD, "hpValuePath")));
  let max = Number(getProperty(actor, game.settings.get(MOD, "hpMaxPath")));
  if (!Number.isFinite(max) || max <= 0) max = Number(getProperty(actor, "system.attributes.hp.max"));
  if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) return null;
  return Math.min(100, Math.max(0, (value / max) * 100));
}

/** 規則：選出「門檻 ≥ 目前血量%」中門檻最低的那階；都不符合時用最高那階 */
function pickTier(tiers, pct) {
  const valid = (tiers ?? []).filter(t => t.sound).sort((a, b) => a.threshold - b.threshold);
  return valid.find(t => pct <= t.threshold) ?? valid.at(-1);
}

function getConfig(combat) {
  return combat?.getFlag(MOD, "config");
}

/* -------------------------------------------- */
/*  核心：評估血量並切歌                          */
/* -------------------------------------------- */

function queueEvaluate(combat) {
  if (!isResponsibleGM()) return;
  return enqueue(() => evaluate(combat));
}

async function evaluate(combat) {
  if (!combat?.started || !game.combats.has(combat.id)) return;
  const cfg = getConfig(combat);
  if (!cfg?.combatantId) return;
  const combatant = combat.combatants.get(cfg.combatantId);
  const pct = hpPercent(combatant?.actor);
  if (pct === null) return;

  const tier = pickTier(cfg.tiers, pct);
  if (!tier) return;
  const current = combat.getFlag(MOD, "current");
  if (current === tier.sound) return;

  await switchTo(combat, current, tier.sound);
}

async function switchTo(combat, oldUuid, newUuid) {
  const newSound = await fromUuid(newUuid);
  if (!newSound) {
    ui.notifications.warn(`HP Combat BGM：找不到音軌 ${newUuid}`);
    return;
  }

  // 第一次播放戰鬥 BGM：記錄並停止原本的音樂
  if (combat.getFlag(MOD, "previous") === undefined) {
    const previous = [];
    if (game.settings.get(MOD, "stopOtherMusic")) {
      for (const playlist of game.playlists) {
        for (const sound of playlist.sounds) {
          if (!sound.playing) continue;
          previous.push(sound.uuid);
          await playlist.stopSound(sound);
        }
      }
    }
    await combat.setFlag(MOD, "previous", previous);
  }

  if (oldUuid) {
    const oldSound = await fromUuid(oldUuid);
    if (oldSound?.playing) await oldSound.parent.stopSound(oldSound);
  }

  if (game.settings.get(MOD, "forceLoop") && !newSound.repeat) {
    await newSound.update({ repeat: true });
  }
  await newSound.parent.playSound(newSound);
  await combat.setFlag(MOD, "current", newUuid);
}

async function stopCurrent(combat) {
  const current = combat.getFlag(MOD, "current");
  if (!current) return;
  const sound = await fromUuid(current);
  if (sound?.playing) await sound.parent.stopSound(sound);
}

/* -------------------------------------------- */
/*  Hooks：血量變化 / 戰鬥進行 / 戰鬥結束          */
/* -------------------------------------------- */

function onActorChanged(actor) {
  if (!isResponsibleGM() || !actor) return;
  for (const combat of game.combats) {
    if (!combat.started) continue;
    const cfg = getConfig(combat);
    const combatant = cfg && combat.combatants.get(cfg.combatantId);
    if (combatant?.actor?.uuid === actor.uuid) queueEvaluate(combat);
  }
}

Hooks.on("updateActor", actor => onActorChanged(actor));
// 未連結的 token（大部分怪物）血量存放在 token 的 delta 中
Hooks.on("updateToken", (token, changes) => {
  if (changes.delta) onActorChanged(token.actor);
});

Hooks.on("updateCombat", (combat, changes) => {
  if (!isResponsibleGM()) return;
  const configChanged = foundry.utils.hasProperty(changes, `flags.${MOD}.config`);
  if (("round" in changes) || ("turn" in changes) || configChanged) queueEvaluate(combat);
});

Hooks.on("deleteCombat", combat => {
  if (!isResponsibleGM()) return;
  enqueue(async () => {
    await stopCurrent(combat);
    if (!game.settings.get(MOD, "restoreMusic")) return;
    for (const uuid of combat.getFlag(MOD, "previous") ?? []) {
      const sound = await fromUuid(uuid);
      if (sound && !sound.playing) await sound.parent.playSound(sound);
    }
  });
});

/* -------------------------------------------- */
/*  戰鬥追蹤器右鍵選單                            */
/* -------------------------------------------- */

const MENU_SET = "設為 BGM 追蹤目標";
const MENU_CLEAR = "清除 BGM 追蹤";

function addContextOptions(_app, options) {
  if (options.some(o => o.name === MENU_SET)) return;
  const getId = li => (li instanceof HTMLElement ? li : li[0])?.dataset.combatantId;
  const combat = () => ui.combat.viewed ?? game.combat;

  options.push({
    name: MENU_SET,
    icon: '<i class="fa-solid fa-music"></i>',
    condition: () => game.user.isGM,
    callback: li => openConfig(combat(), getId(li))
  });
  options.push({
    name: MENU_CLEAR,
    icon: '<i class="fa-solid fa-volume-xmark"></i>',
    condition: li => game.user.isGM && getConfig(combat())?.combatantId === getId(li),
    callback: () => clearTarget(combat())
  });
}

Hooks.on("getCombatantContextOptions", addContextOptions);
Hooks.on("getCombatTrackerEntryContext", addContextOptions);
Hooks.on("getCombatTracker5eEntryContext", addContextOptions);

// 不依賴 hook 名稱：直接包裝戰鬥追蹤器（dnd5e 為 CombatTracker5e）產生右鍵選單的方法
Hooks.once("setup", () => {
  const cls = CONFIG.ui.combat;
  const original = cls?.prototype?._getEntryContextOptions;
  if (typeof original !== "function") {
    console.warn(`${MOD} | 找不到 _getEntryContextOptions，無法加入右鍵選單`);
    return;
  }
  cls.prototype._getEntryContextOptions = function (...args) {
    const options = original.apply(this, args);
    addContextOptions(this, options);
    return options;
  };
  console.log(`${MOD} | 已加入戰鬥追蹤器右鍵選單（${cls.name}）`);
});

/** 備用：選取一個 token 後呼叫，將它設為目標 */
async function configureSelected() {
  const token = canvas.tokens.controlled[0];
  const combat = game.combat;
  if (!token || !combat) return ui.notifications.warn("HP Combat BGM：請先選取一個 token，並確認有進行中的戰鬥。");
  const combatant = combat.combatants.find(c => c.tokenId === token.id);
  if (!combatant) return ui.notifications.warn("HP Combat BGM：選取的 token 不在目前的戰鬥中。");
  return openConfig(combat, combatant.id);
}

// 在追蹤器中標示被追蹤的戰鬥者
Hooks.on("renderCombatTracker", (app, html) => {
  const root = html instanceof HTMLElement ? html : html[0];
  const id = getConfig(app.viewed)?.combatantId;
  if (!id) return;
  const li = root.querySelector(`[data-combatant-id="${id}"]`);
  const name = li?.querySelector(".token-name, h4");
  if (name && !name.querySelector(".hcb-marker")) {
    name.insertAdjacentHTML("beforeend", ' <i class="fa-solid fa-music hcb-marker" data-tooltip="BGM 追蹤目標"></i>');
  }
});

/* -------------------------------------------- */
/*  設定對話框                                   */
/* -------------------------------------------- */

function soundOptions(selected) {
  const opts = ['<option value="">— 選擇音軌 —</option>'];
  for (const playlist of game.playlists) {
    const group = playlist.sounds.contents
      .map(s => `<option value="${s.uuid}" ${s.uuid === selected ? "selected" : ""}>${foundry.utils.escapeHTML(s.name)}</option>`)
      .join("");
    if (group) opts.push(`<optgroup label="${foundry.utils.escapeHTML(playlist.name)}">${group}</optgroup>`);
  }
  return opts.join("");
}

function rowHTML(tier = { threshold: 100, sound: "" }) {
  return `<div class="hcb-row">
    <span>血量 ≤</span>
    <input type="number" class="hcb-threshold" min="0" max="100" step="1" value="${tier.threshold}">
    <span>%</span>
    <select class="hcb-sound">${soundOptions(tier.sound)}</select>
    <button type="button" class="hcb-remove" data-tooltip="刪除"><i class="fa-solid fa-trash"></i></button>
  </div>`;
}

async function openConfig(combat, combatantId) {
  if (!game.user.isGM) return;
  const combatant = combat?.combatants.get(combatantId);
  if (!combatant) return ui.notifications.warn("HP Combat BGM：找不到該戰鬥者。");

  const cfg = getConfig(combat);
  const baseActor = game.actors.get(combatant.actorId);
  let tiers =
    (cfg?.combatantId === combatantId && cfg.tiers) ||
    baseActor?.getFlag(MOD, "tiers") ||
    game.settings.get(MOD, "lastTiers");
  if (!tiers?.length) tiers = [{ threshold: 100, sound: "" }, { threshold: 50, sound: "" }, { threshold: 25, sound: "" }];

  const content = `
    <p class="hcb-hint">目標：<strong>${foundry.utils.escapeHTML(combatant.name)}</strong>
    （目前血量 ${Math.round(hpPercent(combatant.actor) ?? 0)}%）<br>
    規則：播放「門檻 ≥ 目前血量%」中門檻最低的那首。例如 100 / 50 / 25：
    血量 60% 播 100 那首，40% 播 50 那首，10% 播 25 那首。可加一階 0% 作為擊倒時的音樂。</p>
    <div class="hcb-rows">${tiers.map(rowHTML).join("")}</div>
    <button type="button" class="hcb-add"><i class="fa-solid fa-plus"></i> 新增階段</button>`;

  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: "HP Combat BGM 設定", icon: "fa-solid fa-music" },
    position: { width: 560 },
    classes: ["hcb-dialog"],
    content,
    rejectClose: false,
    render: (_event, dialog) => {
      const root = dialog.element ?? dialog;
      const rows = root.querySelector(".hcb-rows");
      root.querySelector(".hcb-add").addEventListener("click", () => {
        rows.insertAdjacentHTML("beforeend", rowHTML({ threshold: 0, sound: "" }));
      });
      rows.addEventListener("click", ev => {
        const btn = ev.target.closest(".hcb-remove");
        if (btn) btn.closest(".hcb-row").remove();
      });
    },
    buttons: [
      {
        action: "save", label: "儲存", icon: "fa-solid fa-check", default: true,
        callback: (_event, button) => [...button.form.querySelectorAll(".hcb-row")]
          .map(r => ({
            threshold: Number(r.querySelector(".hcb-threshold").value) || 0,
            sound: r.querySelector(".hcb-sound").value
          }))
          .filter(t => t.sound)
      },
      { action: "cancel", label: "取消", icon: "fa-solid fa-xmark" }
    ]
  });

  if (!Array.isArray(result)) return;
  if (!result.length) return ui.notifications.warn("HP Combat BGM：至少要選一首音軌。");

  await game.settings.set(MOD, "lastTiers", result);
  await baseActor?.setFlag(MOD, "tiers", result); // 記住這個生物的配樂，下次自動帶入
  await combat.setFlag(MOD, "config", { combatantId, tiers: result });
  ui.combat.render();

  if (!combat.started) ui.notifications.info(`已設定 ${combatant.name} 為 BGM 追蹤目標，開始戰鬥後會自動播放。`);
}

async function clearTarget(combat) {
  if (!combat) return;
  await enqueue(async () => {
    await stopCurrent(combat);
    await combat.unsetFlag(MOD, "config");
    await combat.unsetFlag(MOD, "current");
  });
  ui.combat.render();
}
