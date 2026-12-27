export const STEMS: Record<string, { label: string; color: string }> = {
  drums: { label: "Ударные", color: "#ea580c" },
  bass: { label: "Бас", color: "#2563eb" },
  vocals: { label: "Вокал", color: "#db2777" },
  piano: { label: "Пианино", color: "#0d9488" },
  ac_guitar: { label: "Акустическая гитара", color: "#ca8a04" },
  e_guitar: { label: "Электрогитара", color: "#dc2626" },
  wind: { label: "Духовые", color: "#65a30d" },
  pitched_perc: { label: "Мелодическая перкуссия", color: "#7c3aed" },
  keys: { label: "Клавишные", color: "#0284c7" },
  sitar: { label: "Ситар", color: "#a16207" },
  sfx: { label: "Эффекты", color: "#64748b" },
  strings: { label: "Струнные", color: "#9333ea" },
}

/** Below this level the model found practically nothing for the stem. */
export const SILENT_DB = -50
