'use strict'

const paths = {
  home:'M3 10 12 3l9 7v10H15v-7H9v7H3Z',
  game:'M9 2h6M12 2v3M18 7l2-2M12 13l3-4 M12 5a8 8 0 1 1 0 16 8 8 0 0 1 0-16',
  layers:'m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  history:'M3 4v6h6M3.5 10a9 9 0 1 1 1.6 8M12 7v5l3 2',
  tv:'M4 4h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V6q0-2 2-2M8 21h8',
  mobile:'M8 2h8q3 0 3 3v14q0 3-3 3H8q-3 0-3-3V5q0-3 3-3M11 18.5h2',
  sound:'M3 9h4l5-4v14l-5-4H3zM16 8q4 4 0 8M19 5q7 7 0 14',
  mute:'M3 9h4l5-4v14l-5-4H3zM16 10l5 5m0-5-5 5',
  flag:'M5 22V4c5-6 9 4 15 0v10c-6 4-10-6-15 0',
  plus:'M12 5v14M5 12h14', minus:'M5 12h14',
  arrow:'M4 12h16m-6-6 6 6-6 6', back:'M20 12H4m6-6-6 6 6 6', upRight:'M6 18 18 6M6 6h12v12',
  forward:'m9 5 7 7-7 7', close:'M6 6l12 12M6 18 18 6',check:'m4 12 5 5 11-11',
  play:'M6 4Q6 2 8 3l13 8q1.5 1 0 2L8 21q-2 1-2-1Z',
  pause:'M6 4h4v16H6zm8 0h4v16h-4z',
  next:'M4 5v14l10-7zm13 0h2v14h-2Z', prev:'M20 5v14l-10-7zM5 5h2v14H5Z',
  more:'M4 12a1.3 1.3 0 1 1 2.6 0 1.3 1.3 0 1 1-2.6 0M10.7 12a1.3 1.3 0 1 1 2.6 0 1.3 1.3 0 1 1-2.6 0M17.4 12a1.3 1.3 0 1 1 2.6 0 1.3 1.3 0 1 1-2.6 0',
  settings:'M3 6h5m4 0h9M3 12h10m4 0h4M3 18h3m4 0h11M8 4v4m9 2v4m-11 2v4',
  undo:'m9 5-6 6 6 6M3 11h12a5 5 0 0 1 5 5v3',
  users:'M9 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8M2 20v-1q0-4 7-4t7 4v1M16 4q6 3.5 0 8M18 15q4 0 4 5',
  out:'M10 4H5q-2 0-2 2v12q0 2 2 2h5M9 12h12m-5-5 5 5-5 5',
  coin:'M12 2a10 10 0 1 1 0 20 10 10 0 1 1 0-20M12 6a6 6 0 1 1 0 12 6 6 0 1 1 0-12M2 12h4m12 0h4M12 2v4m0 12v4',
  expand:'M9 3H3v6m12-6h6v6M3 15v6h6m6 0h6v-6',
  coffee:'M3 9h14v6q0 5-5 5H8q-5 0-5-5ZM17 10h2a3 3 0 0 1 0 6h-2M6 3v2m4-3v3m4-2v2',
  edit:'m4 16 13-13 4 4-13 13-5 1zM14 6l4 4',
  trophy:'M6 3h12v6c0 10-12 10-12 0zM6 5H2q0 7 5 7m11-7h4q0 7-5 7M12 16v5m-5 0h10',
  list:'M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1'
}
function icon(key,size=19) {
  const fill=['play','pause','next','prev','more'].includes(key)
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" fill="${fill?'currentColor':'none'}" stroke="${fill?'none':'currentColor'}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key]}"/></svg>`
}

function gauge() {
  const ticks = Array.from({length:101},(_,i)=>`<path transform="rotate(${(i-50)*2.42} 240 238)" d="M240 16v${i%5?12:19}" stroke-width="${i%5?2.3:3.5}"/>`).join('')
  return `<svg class="gauge" viewBox="0 0 480 365" fill="none" aria-hidden="true">
    <path d="M58 348a213 213 0 1 1 364 0" stroke="#ffffff0d" stroke-width="22"/>
    <g stroke="#44494a" stroke-linecap="round">${ticks}</g>
    <circle cx="240" cy="238" r="198" stroke="#363a3d" pathLength="360" stroke-dasharray="242 118" transform="rotate(149 240 238)"/>
  </svg>`
}

// The two stacks and cards share the same light source.
function bankArt() {
  const spade='M0-19C-4-12-18-6-18 4c0 11 12 12 16 5 0 5-3 8-6 11H8c-3-3-6-6-6-11 4 7 16 6 16-5C18-6 4-12 0-19'
  function stack(x,y,count,dark) {
    let body=''
    for (let i=count-1;i>=0;i--) {
      body+=`<g transform="translate(0 ${i*9})">
        <path d="M-50 0a50 19 0 0 0 100 0v8a50 19 0 0 1-100 0Z" fill="url(#${dark?'coal':'lime'})" stroke="#101710" stroke-width="1"/>
        <path d="M-48 6l6 4v8l-6-4zM-23 17l12 2v8l-12-2zM12 19l12-2v8l-12 2zM43 10l6-5v8l-6 5z" fill="${dark?'#b3df79':'#202721'}"/>
        <ellipse rx="50" ry="19" fill="#1c261a" stroke="#101510"/></g>`
    }
    const accent=dark?'#bfee74':'#243021'
    return `<g transform="translate(${x} ${y})">${body}<g transform="scale(1 .38)">
      <circle r="50" fill="${dark?'url(#coal)':'url(#top)'}" stroke="${dark?'#80857e':'#e3ffb1'}" stroke-width="2"/>
      <circle r="45" fill="none" stroke="${accent}" stroke-width="10" stroke-dasharray="4 8.5" pathLength="100" transform="rotate(64)"/>
      <circle r="36" fill="none" stroke="${accent}" stroke-width="2"/>
      <circle r="31.5" fill="none" stroke="${accent}" stroke-width="1.8" stroke-dasharray="3 3"/>
      <path d="${spade}" fill="${accent}" transform="scale(1.17)"/>
    </g></g>`
  }
  return `<svg class="art" viewBox="0 0 260 160" aria-hidden="true">
    <defs>
      <linearGradient id="lime"><stop stop-color="#678439"/><stop offset=".4" stop-color="#cbff6f"/><stop offset=".8" stop-color="#95bb4b"/><stop offset="1" stop-color="#486124"/></linearGradient>
      <linearGradient id="coal"><stop stop-color="#171a1c"/><stop offset=".3" stop-color="#545b5c"/><stop offset=".9" stop-color="#1f2124"/><stop offset="1" stop-color="#0b0e10"/></linearGradient>
      <linearGradient id="top" x2="1" y2="1"><stop stop-color="#edffc5"/><stop offset=".5" stop-color="#bcfc62"/><stop offset="1" stop-color="#89be3b"/></linearGradient>
      <linearGradient id="face" x2=".25" y2="1"><stop stop-color="#fff"/><stop offset=".7" stop-color="#dedfd8"/><stop offset="1" stop-color="#959990"/></linearGradient>
    </defs>
    <ellipse cx="146" cy="146" rx="100" ry="9" fill="#0006"/>
    <g transform="translate(100 21) rotate(-12 42 58)">
      <rect width="84" height="117" rx="8" fill="url(#top)" stroke="#eeffbc"/>
      <path d="M8 27l6-16 6 16m-9-5h6" stroke="#192013" stroke-width="2.7" fill="none"/>
      <path d="M14 42 7 35l7-6 7 6Z" fill="#192013"/>
    </g>
    <g transform="translate(142 18) rotate(17 43 61)">
      <rect y="3" width="88" height="122" rx="8" fill="#0004"/>
      <rect width="88" height="122" rx="8" fill="url(#face)" stroke="#fff"/>
      <path d="M8 25l6-16 6 16m-9-5h6" stroke="#141614" stroke-width="2.7" fill="none"/>
      <path d="${spade}" transform="translate(14 34) scale(.36)" fill="#151715"/>
      <path d="${spade}" transform="translate(46 63) scale(1.25)" fill="#151715"/>
    </g>
    ${stack(77,70,6,false)}
    <g transform="translate(174 111) rotate(-12) scale(.88)">${stack(0,0,3,true)}</g>
  </svg>`
}
