const svgPaths={
  trophy:'M7 3h10v6a5 5 0 0 1-10 0zM7 5H3v2a5 5 0 0 0 5 5m9-7h4v2a5 5 0 0 1-5 5m-4 2v4m-5 3h10m-8-3h6',
  share:'M15.5 6.5l-7 4m0 3 7 4M8.5 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM21 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm0 14a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  copy:'M10 8h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2ZM15 5V4a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h.5',
  key:'M14 4a6 6 0 1 1-1.8 9.7L5 21H2v-4l7.2-7.2A6 6 0 0 1 14 4ZM16 8h.1',
  crown:'M2 6l5 4 5-7 5 7 5-4-3 12H5L2 6Zm4 15h12',
  user:'M17 7a5 5 0 1 1-10 0 5 5 0 1 1 10 0Zm-14 14a9 7 0 0 1 18 0',
  download:'M12 3v12m-5-5 5 5 5-5M3 16v5h18v-5',
  lock:'M7 10V7a5 5 0 0 1 10 0v3m-11 0h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Zm6 5v2',
  pin:'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 0-6 0 3 3 0 0 0 6 0Z',
  plus:'M12 4v16 M4 12h16',minus:'M4 12h16', close:'m5 5 14 14M19 5 5 19',
  play:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0ZM10 8l6 4-6 4Z',
  pause:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0ZM9.5 8.8v6.4m5-6.4v6.4',
  layers:'m2 7 10-5 10 5-10 5z M2 12l10 5 10-5 M2 17l10 5 10-5',
  fit:'M8 4H4v4m12-4h4v4m0 8v4h-4m-8 0H4v-4',
  locate:'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM12 1v3M1 12h3m8 8v3m8-11h3M14.5 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z',
  search:'M18.5 10.5a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM16.4 16.4 22 22',
  arrow:'m9 5 7 7-7 7',down:'m5 9 7 7 7-7',check:'m4 13 5 5L20 6',
  bolt:'M14 1 3 14h8l-1 9 11-14h-9Z',
  cycle:'M8 16a3.25 3.25 0 1 1-6.5 0 3.25 3.25 0 1 1 6.5 0Zm14.5 0a3.25 3.25 0 1 1-6.5 0 3.25 3.25 0 1 1 6.5 0ZM10 6H7m1.5 0L12 16H5l3.5-7H16l-4 7m7 0L15 4h-2',
  parcel:'m12 2 9 5-9 5-9-5 9-5ZM3 7v10l9 5 9-5V7m-9 5v10m-4-17 9 5v4',
  camera:'M3 7h4l2-3h6l2 3h4v13H3zM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  history:'M3 11a9 9 0 1 1 2 7M3 5v6h6 M12 7v5l4 2',
  route:'M8 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0Zm14 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM8 6h9a3 3 0 0 1 0 6H7a3 3 0 0 0 0 6h9'
};
function icon(key,size=21){
  return '<svg aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="'+(key==='bolt'?'currentColor':'none')+'" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="'+svgPaths[key]+'"/></svg>';
}
function avatar(pic){
  if(/^[a-f0-9]{32}$/.test(String(pic)))return '<img class="avatar" alt="" src="/api/portrait/'+pic+'">';
  if(typeof pic==="string" && /^data:image\/(jpeg|png|webp);base64,[\w+/=]+$/.test(pic))return '<img class="avatar" alt="" src="'+pic+'">';
  return '<span aria-hidden="true" class="avatar hero h'+(Number(pic)||0)+'"></span>';
}
