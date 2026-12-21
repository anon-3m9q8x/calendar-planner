/* mk-icons.js — 印に使うアイコンの一覧（予定の種類ごと）。絵は public/mk/<キー>.webp（128px・透過、角丸のタイル）
   アイコンを増やすときは、画像を public/mk/ に置き、GROUPS の items に [キー, 名前, 色] を足す（キーは英小文字・数字・ハイフン）。
   色は印を選ぶボタンの枠などに使う。 */
(function () {
  'use strict';
  var GROUPS = [
    { name: '予定・状態', items: [['plan', '予定・未定', '#4f86d9'], ['star', '重要な日', '#8a6fd8'], ['alert', '注意', '#e8743c'], ['heart', '楽しみ・デート', '#e45c86']] },
    { name: '仕事・学び', items: [['work', '仕事', '#3f6fc4'], ['pc', '作業・PC', '#6f7de0'], ['school', '学校・授業', '#8c6fe0']] },
    { name: '暮らし', items: [['home', '家', '#5aa84a'], ['shop', '買い物', '#5aa84a'], ['meal', '食事', '#ef9a2e'], ['restaurant', '外食・お店', '#6db35a'], ['gift', 'プレゼント', '#9a7be0'], ['pet', 'ペット', '#d9a46a']] },
    { name: '健康・からだ', items: [['checkup', '健診・診察', '#33b8b0'], ['hospital', '病院・通院', '#4f86d9'], ['workout', '運動・ジム', '#6db35a'], ['walk', 'ランニング・散歩', '#2fb5c4'], ['bath', '温泉・お風呂', '#ef7a4a']] },
    { name: 'おでかけ・移動', items: [['car', '車', '#4f86d9'], ['train', '電車', '#2fb5c4'], ['plane', '飛行機', '#4fa6e8'], ['travel', '旅行・出張', '#2fb5c4'], ['camera', '写真・観光', '#4f86d9'], ['camp', 'キャンプ・自然', '#4fa6e8'], ['snow', '雪・冬の予定', '#4f86d9'], ['dayoff', '晴れ・休み', '#f0b43c']] },
    { name: '趣味・行事', items: [['movie', '映画', '#8c6fe0'], ['game', 'ゲーム', '#7a5bd0'], ['music', '音楽', '#e45c86'], ['live', 'カラオケ・ライブ', '#8c6fe0'], ['guitar', '楽器・練習', '#ef9a2e'], ['soccer', 'サッカー', '#6db35a'], ['baseball', '野球', '#4fa6e8'], ['party', 'お祝い・パーティー', '#e45c86'], ['birthday', '誕生日', '#f0b43c']] }
  ];
  // 以前の線画アイコンのキー → いまの絵（近いものが無いキーは記号の文字で表示）
  var ALIAS = { dog: 'pet', cat: 'pet', biztrip: 'travel', sports: 'soccer', beach: 'camp', mountain: 'camp', garden: 'camp',
    cafe: 'restaurant', drink: 'restaurant', cook: 'meal', online: 'pc', meeting: 'work', call: 'work', mail: 'work', present: 'work',
    study: 'school', exam: 'school', memo: 'school', book: 'school', dentist: 'hospital', medicine: 'hospital', vaccine: 'hospital', pulse: 'checkup',
    swim: 'workout', bike: 'workout', ticket: 'live', bus: 'car', hotel: 'travel' };
  var BY = {}, FILES = [];
  GROUPS.forEach(function (g) { g.items.forEach(function (x) { BY[x[0]] = { k: x[0], label: x[1], color: x[2], group: g.name }; FILES.push('/mk/' + x[0] + '.webp'); }); });
  function get(k) { return BY[k] || BY[ALIAS[k]] || null; }
  function html(k) {
    var x = get(k); if (!x) return '';
    return '<img class="mki" src="/mk/' + x.k + '.webp" alt="" draggable="false" decoding="async">';
  }
  window.MKI = { groups: GROUPS, get: get, svg: html, html: html, files: FILES };
})();
