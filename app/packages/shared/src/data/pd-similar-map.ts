/**
 * «Похожее движение»: упражнение, своей пары в public-domain базе не имеющее,
 * но являющееся вариацией уже сопоставленного — тот же снаряд, та же целевая
 * мышца, а лишние слова в названии меняют только хват, наклон или опору.
 *
 * Зачем отдельной картой, а не в PD_MEDIA_MAP: это НЕ то же самое упражнение,
 * и выдавать его за точное было бы обманом. Такой кадр помечается в интерфейсе
 * подписью «похожее», а mediaId приходит с префиксом «~».
 *
 * Отбор консервативный: пары, где лишнее слово меняет само движение (single,
 * archer, jump, assisted, reverse, incline, planche и ещё полсотни), отброшены
 * целиком — фото двуногой становой под «становой на одной ноге» хуже пустой
 * плитки. Из 821 упражнения без пары проверку прошли 52.
 * Ключ — media_id нашего сида, значение — id в PD-базе.
 */
export const PD_SIMILAR_MAP: Record<string, string> = {
  "2NpxjC1": "Hammer_Curls",   // dumbbell hammer curl v. 2 → dumbbell hammer curl
  "2sQGZ5b": "One_Arm_Dumbbell_Preacher_Curl",   // dumbbell one arm standing hammer curl → dumbbell one arm standing curl
  "4hATdoB": "Standing_One-Arm_Cable_Curl",   // cable rope one arm hammer preacher curl → cable one arm curl
  "7E06s6d": "Pushups",   // chest tap push-up (male) → push-up
  "8fgqP5a": "One_Arm_Dumbbell_Preacher_Curl",   // dumbbell standing one arm concentration curl → dumbbell one arm standing curl
  "AQ0mC4Y": "Side_Lateral_Raise",   // dumbbell full can lateral raise → dumbbell lateral raise
  "BCGQ6J5": "Cable_Preacher_Curl",   // cable close grip curl → cable curl
  "BqgCRif": "Cuban_Press",   // dumbbell cuban press v. 2 → dumbbell cuban press
  "bRlbdjK": "Dumbbell_Shrug",   // dumbbell decline shrug v. 2 → dumbbell decline shrug
  "dXz8zjF": "Cable_Preacher_Curl",   // cable drag curl → cable curl
  "e4ojVhP": "Dumbbell_Bicep_Curl",   // dumbbell revers grip biceps curl → dumbbell biceps curl
  "eHBlPsa": "Standing_One-Arm_Cable_Curl",   // cable one arm preacher curl → cable one arm curl
  "epOSYUZ": "Pushups",   // modified hindu push-up (male) → push-up
  "fKZgDEO": "Calf_Raise_On_A_Dumbbell",   // single leg calf raise (on a dumbbell) → dumbbell single leg calf raise
  "h8LFzo9": "Lying_Triceps_Press",   // barbell lying triceps extension skull crusher → barbell lying triceps extension
  "HDYiZcY": "Cross_Body_Hammer_Curl",   // dumbbell cross body hammer curl v. 2 → dumbbell cross body hammer curl
  "HPlPoQA": "Cable_Preacher_Curl",   // cable hammer curl (with rope) → cable curl
  "hvV79Si": "Seated_Cable_Rows",   // cable low seated row → cable seated row
  "hwygydB": "Preacher_Hammer_Dumbbell_Curl",   // dumbbell preacher curl over exercise ball → dumbbell preacher curl
  "IeTIEqg": "Front_Barbell_Squat",   // barbell front chest squat → barbell front squat
  "KOpzGBL": "Dumbbell_Bicep_Curl",   // dumbbell waiter biceps curl → dumbbell biceps curl
  "LIGZSTA": "One_Arm_Dumbbell_Preacher_Curl",   // dumbbell one arm prone hammer curl → dumbbell one arm prone curl
  "Lt3iWnf": "Dumbbell_Flyes",   // dumbbell fly on exercise ball → dumbbell fly
  "lyKCLmK": "Seated_Dumbbell_Curl",   // dumbbell seated revers grip concentration curl → dumbbell seated curl
  "mgejmGP": "Sit-Up",   // prisoner half sit-up (male) → half sit-up (male)
  "Mxa7Cr8": "Inverted_Row",   // inverted row on bench → inverted row
  "NCmbLCw": "Pushups",   // push-up (wall) v. 2 → push-up (wall)
  "NvfE43H": "Cable_Preacher_Curl",   // cable concentration curl → cable curl
  "P9ZRyLT": "Dumbbell_Flyes",   // hyght dumbbell fly → dumbbell fly
  "pvBMLHA": "Pushups",   // push-up plus → push-up
  "Q6bvyen": "Hanging_Leg_Raise",   // hanging straight twisting leg hip raise → hanging straight leg hip raise
  "qcY50ZD": "Seated_Cable_Rows",   // cable seated wide-grip row → cable seated row
  "qEse6fe": "Pushups",   // shoulder tap push-up → push-up
  "qg2PGl6": "Barbell_Glute_Bridge",   // barbell glute bridge two legs on bench (male) → barbell glute bridge
  "QLRmNeT": "Alternate_Hammer_Curl",   // dumbbell seated alternate hammer curl on exercise ball → dumbbell alternate seated hammer curl
  "QTXKWPh": "Cable_Preacher_Curl",   // cable pulldown bicep curl → cable curl
  "QyO6Uma": "Decline_Smith_Press",   // smith machine reverse decline close grip bench press → smith decline reverse-grip press
  "SJqRxOt": "Seated_Cable_Rows",   // cable rope seated row → cable seated row
  "T8UpLkb": "Chin-Up",   // mixed grip chin-up → chin-up
  "Tq6gbK6": "Seated_Cable_Rows",   // cable straight back seated row → cable seated row
  "UFGF6gk": "Seated_Cable_Rows",   // cable rope crossover seated row → cable seated row
  "uX3sUBz": "Inverted_Row",   // inverted row v. 2 → inverted row
  "veXwo0D": "Seated_Cable_Rows",   // cable floor seated wide-grip row → cable seated row
  "VnfUNW7": "Chin-Up",   // close grip chin-up → chin-up
  "VPPtusI": "Inverted_Row",   // inverted row bent knees → inverted row
  "wi2H9QX": "Decline_Smith_Press",   // smith wide grip decline bench press → smith decline bench press
  "wt6rwjk": "Bent_Over_Two-Dumbbell_Row",   // dumbbell palm rotational bent over row → dumbbell bent over row
  "wVompEp": "Pushups",   // push up on bosu ball → push-up (bosu ball)
  "YtgD7Xq": "Pullups",   // shoulder grip pull-up → pull-up
  "Z5YStHW": "Triceps_Stretch",   // overhead triceps stretch → triceps stretch
  "zoOvPcx": "Smith_Machine_Bench_Press",   // smith wide grip bench press → smith bench press
  "ZXnjcOQ": "Standing_One-Arm_Cable_Curl",   // cable one arm reverse preacher curl → cable reverse one arm curl
};
