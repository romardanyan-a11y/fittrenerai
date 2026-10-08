/**
 * Анимации ExerciseDB для упражнений ядра каталога, у которых не было пары через кадры
 * free-exercise-db (PD_EXERCISE_MAP → PD_MEDIA_MAP): 12 частых упражнений генератора —
 * тяга верхнего блока, жим ногами, румынская тяга… — показывали серый значок гантели
 * вместо анимации (разбор глазами клиента 08.10.2026). Ключ — media_id ExerciseDB
 * (packages/db/seed/data/exercisedb.json), подобран вручную по названию и движению.
 *
 * Без пары оставлена только «Планка»: в базе есть лишь планка с блином на спине — лучше
 * значок, чем чужая техника.
 */
export const CORE_XDB_MEDIA: Record<string, string> = {
  ex_cable_fly: 'Pr9Rhf4', // cable standing fly
  ex_lat_pulldown: 'LEprlgG', // cable lat pulldown full range of motion
  ex_leg_press: '10Z2DXU', // sled 45° leg press
  ex_bulgarian: 'qx4fgX7', // dumbbell single leg split squat (задняя нога на скамье)
  ex_rdl: 'wQ2c4XD', // barbell romanian deadlift
  ex_db_shoulder_press: 'znQUdHY', // dumbbell seated shoulder press
  ex_lat_raise: 'DsgkuIt', // dumbbell lateral raise
  ex_face_pull: 'ZfyAGhK', // cable standing rear delt row (with rope) — тяга каната к лицу
  ex_tricep_pushdown: '3ZflifB', // cable pushdown
  ex_side_plank: 'RKjH6Lt', // side bridge v. 2 — боковая планка
  ex_pallof: '9pa4H5m', // band horizontal pallof press — то же движение, с резинкой
};
