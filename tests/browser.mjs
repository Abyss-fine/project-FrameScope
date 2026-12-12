// Не нужен для запуска сайта. Необязательная проверка установленным Chrome (Node.js 24).
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { writeFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import express from 'express';
import { openDatabase } from '../src/db/database.js';
import { createApp } from '../src/app.js';

const chromePath=process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
assert.ok(existsSync(chromePath),'Для этой необязательной проверки укажи установленный Chrome через CHROME_PATH.');
const db=openDatabase();
const measured=db.prepare("SELECT * FROM benchmarks WHERE data_type='measured' AND cpu_id IS NOT NULL AND ram_gb IS NOT NULL ORDER BY id LIMIT 1").get();
const model=db.prepare("SELECT * FROM benchmarks WHERE data_type='estimated' AND game_id=2 AND gpu_id=(SELECT id FROM graphics_cards WHERE model=?) ORDER BY id LIMIT 1").get('NVIDIA GeForce RTX 4070');
assert.ok(measured&&model,'Сначала выполни npm run import.');
const app=createApp(db);
const pagesDirectory = resolve('_site');
const checkPages = existsSync(join(pagesDirectory, 'assets/js/data/pages-catalog.json'));
const pagesPrefix = '/project-FrameScope';
const pagesApp = express().use(pagesPrefix, express.static(pagesDirectory));
let delayEstimate=false;
const server=createServer((request,response)=>{
  if (checkPages && request.url.startsWith(pagesPrefix + '/')) {
    pagesApp(request, response);
    return;
  }
  // Для проверки устаревшего ответа задерживаем настоящий обработчик; данные по-прежнему из SQLite.
  if(delayEstimate&&request.url==='/api/benchmarks/estimate')setTimeout(()=>app(request,response),250);
  else app(request,response);
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const profile=await mkdtemp(join(tmpdir(),'framescope-browser-'));
const artifacts=resolve('test-artifacts');await mkdir(artifacts,{recursive:true});
const chrome=spawn(chromePath,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const errors=[];let socket,checks=0;
let checkingStaticSite = false;
const pagesRequests = [];
const check=(message,value=true)=>{assert.ok(value,message);checks++;console.log('PASS '+message);};
try {
  const debugUrl=await new Promise((resolve,reject)=>{
    let log='';const timer=setTimeout(()=>reject(Error('Chrome startup timeout')),20000);
    chrome.stderr.on('data',chunk=>{log+=chunk;const match=log.match(/DevTools listening on (ws:\/\/[^\s]+)/);if(match){clearTimeout(timer);resolve(match[1]);}});
    chrome.once('error',reject);
  });
  const http=debugUrl.replace('ws:','http:').split('/devtools/')[0];
  const pages=await fetch(http+'/json/list').then(response=>response.json());
  socket=new WebSocket(pages.find(page=>page.type==='page').webSocketDebuggerUrl);await once(socket,'open');
  let id=0;const pending=new Map();
  socket.addEventListener('message',event=>{
    const message=JSON.parse(event.data);
    if(message.id){const task=pending.get(message.id);if(!task)return;pending.delete(message.id);message.error?task.reject(Error(JSON.stringify(message.error))):task.resolve(message.result);}
    else if(message.method==='Runtime.exceptionThrown')errors.push(JSON.stringify(message.params.exceptionDetails));
    else if(message.method==='Network.responseReceived'){
      const {url,status}=message.params.response;
      if(url.startsWith(base)&&status>=400&&!url.includes('/api/benchmarks/estimate')&&!url.includes('/api/games/'))errors.push(`${status}: ${url}`);
    }
    else if (message.method === 'Network.requestWillBeSent') {
      if (checkingStaticSite) pagesRequests.push(message.params.request.url);
    }
  });
  const call=(method,params={})=>new Promise((resolve,reject)=>{const current=++id;pending.set(current,{resolve,reject});socket.send(JSON.stringify({id:current,method,params}));});
  const evaluate=async expression=>{const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(JSON.stringify(result.exceptionDetails));return result.result.value;};
  const waitFor=async expression=>{for(let attempt=0;attempt<240;attempt++){try{if(await evaluate(expression))return;}catch{}await sleep(50);}throw Error('Timeout: '+expression);};
  const go=async(path,ready)=>{await call('Page.navigate',{url:base+'/'+path});await waitFor('location.href==='+JSON.stringify(base+'/'+path)+' && document.readyState==="complete" && document.querySelector("[data-site-header] .navbar") && ('+ready+')');};
  const resize=width=>call('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:false});
  const keyCodes={ArrowDown:40,ArrowUp:38,Enter:13,Escape:27};
  const press=async key=>{await call('Input.dispatchKeyEvent',{type:'keyDown',key,code:key,windowsVirtualKeyCode:keyCodes[key],nativeVirtualKeyCode:keyCodes[key]});await call('Input.dispatchKeyEvent',{type:'keyUp',key,code:key,windowsVirtualKeyCode:keyCodes[key],nativeVirtualKeyCode:keyCodes[key]});};
  const typeChoice=async(name,text)=>{
    await evaluate(`(()=>{const input=document.querySelector('[name="${name}"]');input.scrollIntoView({block:'center',behavior:'instant'});input.focus({preventScroll:true});input.value='';})()`);
    await call('Input.insertText',{text});
    await waitFor(`document.querySelector('[name="${name}"]').getAttribute('aria-expanded')==='true'`);
  };
  const chooseSuggestion=async(name,search,attribute,expected)=>{
    await typeChoice(name,search);
    const option = `Array.from(document.querySelectorAll('#${name}-suggestions [data-model-id]')).find(option => ${attribute} === ${JSON.stringify(expected)})`;
    await waitFor(`Boolean(${option})`);
    const id = await evaluate(`(() => {const option = ${option}; option.click(); return option.dataset.modelId;})()`);
    await waitFor(`document.querySelector('[name="${name}"]').dataset.choiceId==='${id}'`);
  };
  const selectChoice=async(name,id)=>{
    const table=name==='game'?'games':name==='gpu'?'graphics_cards':'processors';
    const item=db.prepare('SELECT * FROM '+table+' WHERE id=?').get(id);
    await chooseSuggestion(name, item.model??item.name, 'option.dataset.modelId', String(id));
  };
  const selectPublished = (name, title) => chooseSuggestion(name, title, 'option.firstElementChild.textContent', title);
  const change=async(name,value)=>evaluate(`(()=>{const field=document.querySelector('[name="${name}"]');field.value=${JSON.stringify(String(value))};field.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  const ready=()=>waitFor('!document.querySelector("[type=submit]").disabled');
  const setForm=async row=>{
    await selectChoice('game',row.game_id);await selectChoice('cpu',row.cpu_id??1);await selectChoice('gpu',row.gpu_id);await ready();
    await change('ram',row.ram_gb??32);await change('resolution',row.resolution_width+'x'+row.resolution_height);await change('preset',row.graphics_preset);
  };
  const submit=async()=>{await evaluate('document.querySelector("form").requestSubmit()');await waitFor('!document.querySelector("[type=submit]").disabled');};
  const fps=async()=>Number((await evaluate('document.querySelector(".metric strong").firstChild.textContent')).replace('≈','').trim().replace(',','.'));

  await call('Page.enable');await call('Runtime.enable');await call('Network.enable');await resize(1440);
  await go('index.html','document.querySelector("form") && document.querySelectorAll(".game-card").length===6');
  await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
  const heroVideo = 'document.querySelector("#hero-carousel .hero-video")';
  check('статичный кадр перелива загружается', await evaluate(`(async () => {
    const image = document.querySelector('#hero-carousel .hero-image');
    await image.decode();
    return image.naturalWidth > 0;
  })()`));
  await waitFor(`${heroVideo}?.currentTime > 0.1 && !${heroVideo}.hidden`);
  check('перелив зациклен, кадр сохраняет масштаб', await evaluate(`
    ${heroVideo}.loop && ${heroVideo}.muted && getComputedStyle(${heroVideo}).transform === 'none'
  `));
  await evaluate('document.querySelector("#about").scrollIntoView({behavior:"instant"})');
  await waitFor(`${heroVideo}.paused`);
  await evaluate('scrollTo({top:0,behavior:"instant"})');
  await waitFor(`!${heroVideo}.paused`);
  check('перелив воспроизводится только на видимом первом экране');
  check('на главном экране только две кнопки переключения слайдов', await evaluate(`
    [...document.querySelectorAll('#hero-carousel button')].map(button => button.dataset.bsSlideTo).join(',') === '0,1'
  `));
  check('CPU, GPU и игра — три доступных комбобокса',await evaluate('document.querySelectorAll("input[role=combobox]").length===3'));
  check('для игры ровно одно поле, без соседнего select/поиска',await evaluate('document.querySelectorAll("[name=game]").length===1 && !document.querySelector("select[name=game]") && !document.querySelector(".fields input[type=search]")'));
  check('служебные подписи спрятаны, техническая панель удалена',await evaluate('!document.querySelector(".availability-options") && !document.querySelector(".hardware-choice-status:not(.visually-hidden)") && !document.querySelector(".form-actions .form-note")'));
  check('нет псевдографика и поля версии',await evaluate('!document.querySelector(".chart-empty") && !document.querySelector("[name=gameVersion]")'));
  check('неиспользуемые дополнительные параметры скрыты',await evaluate('document.querySelector(".graphics-options").hidden'));
  await evaluate('document.querySelector("form").requestSubmit()');check('пустая форма отклонена',await evaluate('!document.querySelector(".form-error").hidden'));
  const resonant=db.prepare('SELECT id FROM games WHERE name=?').get('Control Resonant');
  await typeChoice('game','Control Resonant');await press('ArrowDown');await press('Enter');
  check('игра за пределами исходных десяти выбирается одним полем',await evaluate('document.querySelector("[name=game]").dataset.choiceId==='+JSON.stringify(String(resonant.id))));
  await evaluate('document.querySelector(".hardware-field:has([name=game]) .combobox-clear").click()');
  await typeChoice('game','FrameScope Missing Game XYZ');await press('Escape');
  check('произвольный текст не подменяет выбранную игру',await evaluate('!document.querySelector("[name=game]").checkValidity() && document.querySelector("[name=game]").dataset.choiceId===""'));

  await typeChoice('gpu','RTX 4070');
  check('4070 и SUPER представлены отдельно',await evaluate('[...document.querySelectorAll("#gpu-suggestions [role=option]")].some(node=>node.textContent.includes("SUPER"))'));
  await press('ArrowDown');check('ArrowDown управляет активной подсказкой',await evaluate('!!document.querySelector("[name=gpu]").getAttribute("aria-activedescendant")'));
  await press('ArrowUp');check('ArrowUp поддерживается',await evaluate('document.querySelector("#gpu-suggestions li:last-child").getAttribute("aria-selected")==="true"'));
  await press('Escape');check('Escape закрывает подсказки',await evaluate('document.querySelector("[name=gpu]").getAttribute("aria-expanded")==="false"'));
  await typeChoice('gpu','RTX 4070 SUPER');const superId=await evaluate('Number(document.querySelector("#gpu-suggestions [data-model-id]").dataset.modelId)');
  await press('ArrowDown');await press('Enter');check('Enter выбирает отдельный ID SUPER',superId!==model.gpu_id&&await evaluate('document.querySelector("[name=gpu]").dataset.choiceId==='+JSON.stringify(String(superId))));
  await evaluate('document.querySelector(".hardware-field:has([name=gpu]) .combobox-clear").click()');check('GPU очищается',await evaluate('document.querySelector("[name=gpu]").value===""'));

  await setForm(model);await submit();
  check('оценка исходного датасета помечена estimated',await evaluate('document.querySelector("[data-result-state]").textContent==="Ориентировочный прогноз"'));
  check('FPS округлён и помечен приблизительным',await fps()===170 && await evaluate('document.querySelector(".metric strong").textContent.includes("≈")'));
  check('условная уверенность и источник видны',await evaluate('document.querySelector("[data-result-summary]").textContent.includes("Средняя") && document.querySelector(".result-source").href.includes("pcgamebenchmarks.com")'));
  await evaluate('document.activeElement?.blur()');await sleep(200);check('потеря фокуса не сбрасывает результат',await fps()===170);
  await change('resolution','2560x1440');await submit();
  check('для 1440p получен прогноз вместо отказа',await fps()===125);
  check('коэффициент и низкая уверенность показаны явно',await evaluate('document.querySelector("[data-result-summary]").textContent.includes("0.72") && document.querySelector("[data-result-summary]").textContent.includes("Низкая")'));
  check('1% Low, CPU/GPU usage не выдуманы',await evaluate('[...document.querySelectorAll(".metric strong")].slice(1).every(node=>node.textContent.includes("—"))'));
  await change('preset','medium');await submit();check('учитывается изменение пресета',await fps()===140);
  await selectChoice('game',1);await ready();await change('preset','high');
  check('DLSS/RT/FG без полной основы не навязываются',await evaluate('document.querySelector(".graphics-options").hidden && [...document.querySelectorAll(".graphics-options select")].every(select=>!select.options.length || select.value==="off")'));
  const unsupported={gameId:1,cpuId:1,gpuId:model.gpu_id,ramGb:32,resolution:'2560x1440',graphicsPreset:'high',rayTracingMode:'off',upscalingTechnology:'dlss',upscalingQuality:'quality',frameGenerationMode:'off'};
  const missingTechnology=await fetch(base+'/api/benchmarks/estimate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(unsupported)});
  check('для DLSS без основы нет произвольного бонуса FPS',missingTechnology.status===404);
  const legacy={gameId:measured.game_id,cpuId:measured.cpu_id,gpuId:measured.gpu_id,ramGb:measured.ram_gb,resolution:measured.resolution_width+'x'+measured.resolution_height,graphicsPreset:measured.graphics_preset,rayTracingMode:measured.ray_tracing_mode??'unknown',upscalingMode:measured.upscaling_mode??'unknown',frameGenerationMode:measured.frame_generation_mode??'unknown'};
  const measuredAnswer=await fetch(base+'/api/benchmarks/estimate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(legacy)}).then(response=>response.json());
  check('реальное измерение сохраняет тип и исходный FPS',measuredAnswer.resultType==='measured'&&measuredAnswer.averageFps===measured.average_fps);
  await evaluate(`import('./assets/js/components/results.js').then(module=>module.showResult(${JSON.stringify(measuredAnswer)}))`);
  check('компонент результатов отличает измерение от прогноза',await evaluate('document.querySelector("[data-result-state]").textContent==="Реальный бенчмарк" && !document.querySelector(".metric strong").textContent.includes("≈")'));

  const cpuId=name=>db.prepare('SELECT id FROM processors WHERE model=?').get(name).id;
  const hogwartsRamTest = {
    game_id: db.prepare("SELECT id FROM games WHERE steam_appid='990080'").get().id,
    cpu_id: cpuId('AMD Ryzen 9 9900X'),
    gpu_id: db.prepare("SELECT id FROM graphics_cards WHERE identity_key='geforce rtx 5090|desktop'").get().id,
    ram_gb: 32, resolution_width: 1920, resolution_height: 1080, graphics_preset: 'ultra'
  };
  await setForm(hogwartsRamTest);
  check('профиль памяти необязателен', await evaluate('document.querySelector("[name=ramProfile]").value === "" && !document.querySelector("[name=ramProfile]").required'));
  await change('ramProfile','ddr5-4800');await submit();
  check('профиль памяти отправляется из формы и меняет FPS', await fps()===155 &&
    await evaluate('document.querySelector("[data-result-message]").textContent.includes("DDR5-4800") && document.querySelector(".result-source").href.includes("pcgamer.com")'));
  await change('ramProfile','ddr5-6000');await submit();
  check('смена скорости памяти пересчитывает ту же сборку', await fps()===185);
  await change('ramProfile','');

  const cyber4090=db.prepare("SELECT b.* FROM benchmarks b JOIN graphics_cards g ON g.id=b.gpu_id WHERE b.game_id=1 AND g.model='GeForce RTX 4090' AND b.data_type='estimated' ORDER BY b.id LIMIT 1").get();
  await setForm(cyber4090);await selectChoice('cpu',cpuId('AMD Ryzen 7 9800X3D'));await submit();const fastCpuFps=await fps();
  check('выбран игровой тест CPU и показан отдельный источник',await evaluate('document.querySelector(".result-cpu").textContent==="CPU: игровой тест" && document.querySelector(".result-cpu-source").href.includes("notebookcheck.net") && document.querySelector("[data-result-state]").textContent==="Ориентировочный прогноз"'));
  await selectChoice('cpu',cpuId('Intel Core i5-12400F'));await submit();
  check('без прямого теста CPU включается резервная оценка и меняется FPS',await fps()<fastCpuFps && await evaluate('document.querySelector(".result-cpu").textContent==="CPU: приблизительно" && document.querySelector(".result-explanation").textContent.includes("отношение игровых индексов")'));
  check('CPU-прогноз не выдумывает 1% Low и не заявляет учёт RAM',await evaluate('[...document.querySelectorAll(".metric strong")].slice(1).every(node=>node.textContent.includes("—")) && document.querySelector(".result-short-note").textContent.includes("Влияние объёма RAM не оценено")'));
  await selectChoice('cpu',cpuId('AMD Ryzen 5 5600'));await submit();
  check('для CPU без основы честный статус вместо аналога',await evaluate('document.querySelector(".result-cpu").textContent==="CPU: нет основы" && !document.querySelector(".result-cpu-source")'));
  const farCry=db.prepare("SELECT b.* FROM benchmarks b JOIN games g ON g.id=b.game_id WHERE g.steam_appid='552520' AND b.gpu_id=? AND b.data_type='estimated' ORDER BY b.id LIMIT 1").get(cyber4090.gpu_id);
  await setForm(farCry);await selectChoice('cpu',cpuId('Intel Core i5-12400F'));await submit();
  check('индивидуальный тест CPU этой игры имеет приоритет над игровым индексом',await evaluate('document.querySelector(".result-cpu").textContent==="CPU: игровой тест" && document.querySelector(".result-explanation").textContent.includes("173 FPS")'));
  for(const width of [1440,375]){
    await resize(width);await evaluate('document.querySelector("[data-results]").scrollIntoView({behavior:"instant",block:"start"})');
    check('CPU-результат без горизонтальной прокрутки '+width,await evaluate('document.documentElement.scrollWidth<=innerWidth'));
    const shot=await call('Page.captureScreenshot',{format:'png'});await writeFile(join(artifacts,'cpu-hybrid-'+width+'.png'),Buffer.from(shot.data,'base64'));
  }
  await resize(1440);

  const laptopGpu=db.prepare("SELECT id FROM graphics_cards WHERE model='GeForce RTX 3060 Laptop GPU' AND form_factor='Mobile'").get();
  const desktopGpu=db.prepare("SELECT id FROM graphics_cards WHERE model='GeForce RTX 2060' AND form_factor='Desktop'").get();
  if(laptopGpu&&desktopGpu){
    await setForm({...model,cpu_id:cpuId('AMD Ryzen 5 5600'),gpu_id:desktopGpu.id});
    await submit();const desktopFps=await fps();
    check('Control рассчитывается для RTX 2060 из каталога',desktopFps>0 &&
      await evaluate(`document.querySelector('.result-explanation').textContent.includes('G3D Mark для GeForce RTX 2060') &&
        document.querySelector('.result-confidence').textContent.includes('Низкая')`));
    await selectChoice('gpu',laptopGpu.id);await ready();await submit();
    check('ноутбучная RTX 3060 получает прогноз для своего индекса',await fps()>0 && await fps()!==desktopFps &&
      await evaluate(`document.querySelector('.result-explanation').textContent.includes('G3D Mark для GeForce RTX 3060 Laptop GPU') &&
        document.querySelectorAll('.result-reference-list li').length===2`));
    await change('resolution','3840x2160');await submit();
    check('в 4K FPS по индексу пересчитывается',await fps()>0&&await fps()<desktopFps);
  }

  const gtaGameId=db.prepare("SELECT id FROM games WHERE identity_key='steam:271590'").get().id;
  await typeChoice('cpu','13980HX');
  check('подсказка отличает ноутбучный CPU',await evaluate('document.querySelector("#cpu-suggestions [role=option]").textContent.includes("Ноутбучный")'));
  const historical=db.prepare(`SELECT b.* FROM benchmarks b JOIN graphics_cards g ON g.id=b.gpu_id
    WHERE b.game_id=? AND b.graphics_preset='legacy-2015' AND b.resolution_width=1920
    AND g.model='GeForce GTX 980' AND json_extract(b.conditions_json,'$.series')='gpu' LIMIT 1`).get(gtaGameId);
  if(historical){
    await setForm(historical);await submit();
    check('исторический стенд возвращает опубликованный FPS',await fps()===historical.average_fps &&
      await evaluate('document.querySelector("[data-result-state]").textContent.includes("Исторический замер")'));
    await change('preset','high');await submit();
    check('GTA V Legacy на высоких получает прогноз со средней уверенностью при совпадении сборки',await fps()===historical.average_fps &&
      await evaluate(`document.querySelector('[name=preset]').value==='high' &&
        document.querySelector('.metric strong').textContent.includes('≈') &&
        document.querySelector('.result-confidence').textContent.includes('Средняя') &&
        document.querySelector('.result-explanation').textContent.includes('ориентир') &&
        document.querySelector('.result-source').href.includes('overclockers.ru')`));
    await change('resolution','3840x2160');await submit();
    check('GTA V Legacy в 4K показывает оценку из QHD с низкой уверенностью',await fps()>0 && await fps()<historical.average_fps &&
      await evaluate(`document.querySelector('.metric strong').textContent.includes('≈') &&
        document.querySelector('.result-confidence').textContent.includes('Низкая') &&
        /4K.*QHD.*коэффициент/.test(document.querySelector('.result-explanation').textContent)`));
    await change('resolution','1920x1080');
    const neighbor=db.prepare("SELECT id FROM graphics_cards WHERE identity_key='geforce gtx 1650|desktop'").get();
    if(neighbor){
      await selectChoice('gpu',neighbor.id);await ready();await submit();
      check('прогноз GTA V по соседям использует InnoReviews и показывает два замера',
        await evaluate(`document.querySelector('.metric strong').textContent.includes('≈') &&
          document.querySelectorAll('.pilot-runs li').length===2 &&
          document.querySelector('.result-method').textContent.includes('Индекс растеризации InnoReviews')`));
    }
    if(desktopGpu){
      await selectChoice('gpu',desktopGpu.id);await ready();await change('preset','legacy-2015');await submit();
      const retry=await evaluate('document.querySelector(".result-retry")?.textContent');
      check('из недоступного профиля обзора есть переход к обычному прогнозу',retry==='Рассчитать на высоких');
      await evaluate('document.querySelector(".result-retry").click()');await ready();
      check('кнопка повторяет расчёт для выбранной сборки',await fps()>0 &&
        await evaluate(`document.querySelector('[name=preset]').value==='high' &&
          document.querySelector('.result-explanation').textContent.includes('G3D Mark для GeForce RTX 2060')`));
    }
  }
  await setForm({...model,game_id:gtaGameId,ram_gb:4});
  await typeChoice('gpu','FrameScope Missing GPU');await press('Escape');await ready();await submit();
  check('сверка GTA V доступна даже при отсутствии FPS',await evaluate(`!document.querySelector('[data-requirements]').hidden &&
    document.querySelector('[data-requirements] a').href.includes('support.rockstargames.com') &&
    document.querySelector('[data-requirements] tbody tr:last-child').textContent.includes('Меньше нужного') &&
    document.querySelector('.metric strong').textContent.includes('—')`));
  await evaluate('document.querySelector("[data-requirements] summary").click()');
  for(const width of [1440,320]){
    await resize(width);await evaluate('document.querySelector("[data-requirements]").scrollIntoView({behavior:"instant",block:"start"})');
    check('системные требования помещаются на ширине '+width,await evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth'));
    const shot=await call('Page.captureScreenshot',{format:'png'});await writeFile(join(artifacts,'gta-requirements-'+width+'.png'),Buffer.from(shot.data,'base64'));
  }
  await resize(1440);

  await setForm(model);const hardwareBefore=db.prepare('SELECT (SELECT count(*) FROM processors)+(SELECT count(*) FROM graphics_cards) n').get().n;
  await typeChoice('gpu','FrameScope Nonexistent GPU 99999');await press('Escape');await submit();
  check('полное отсутствие данных объясняется без FPS другой модели',await evaluate('document.querySelector("[data-result-state]").textContent==="Недостаточно данных" && document.querySelector("[data-result-message]").textContent.includes("даже для ориентировочного") && document.querySelector(".metric strong").textContent.includes("—")'));
  await selectChoice('gpu',model.gpu_id);await ready();await typeChoice('cpu','FrameScope Unknown CPU');await press('Escape');await submit();
  check('ручной CPU не подменяется известным',await evaluate('document.querySelector("[data-result-state]").textContent==="Недостаточно данных"'));
  check('ручные названия не добавлены в базу',hardwareBefore===db.prepare('SELECT (SELECT count(*) FROM processors)+(SELECT count(*) FROM graphics_cards) n').get().n);
  await setForm(model);delayEstimate=true;await evaluate('document.querySelector("form").requestSubmit()');await waitFor('document.querySelector("[type=submit]").disabled');await change('ram',16);await sleep(500);delayEstimate=false;
  check('устаревший ответ не отображается',await evaluate('document.querySelector("[data-result-state]").textContent==="Ожидает расчёта"'));
  check('преимущества описывают текущие и будущие функции',await evaluate('[...document.querySelectorAll(".benefit-card h3")].map(node=>node.textContent).join("|")==="Анализ производительности|Сообщество FrameScope"'));
  await evaluate('document.querySelector("#community summary").click()');check('планы по сообществу раскрываются',await evaluate('document.querySelector("#community details").open'));
  await evaluate('document.querySelector(\'.carousel-indicators [data-bs-slide-to="1"]\').click()');
  await waitFor('document.querySelector("[data-slide-announcement]").textContent==="Слайд 2 из 2"');
  check('карусель содержит два слайда и сообщает об изменении',await evaluate('document.querySelectorAll(".carousel-item").length===2 && document.querySelectorAll(".carousel-indicators button").length===2 && document.querySelectorAll(".carousel-item")[1].classList.contains("active")'));
  for(const width of [320,375,768,1024,1440,1920]){await resize(width);check('главная без горизонтальной прокрутки '+width,await evaluate('document.documentElement.scrollWidth<=innerWidth'));}
  await resize(375);await evaluate('document.querySelector(".navbar-toggler").click()');await waitFor('document.querySelector(".navbar-collapse").classList.contains("show")');check('мобильное меню работает');
  await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});check('reduced motion сохранён',await evaluate('getComputedStyle(document.documentElement).scrollBehavior==="auto"'));
  await waitFor(`${heroVideo}.paused && ${heroVideo}.hidden`);
  check('уменьшение движения показывает статичный кадр');
  await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
  await resize(1440);await go('catalog.html','document.querySelectorAll(".game-card").length===24');check('каталог с пагинацией сохранён');
  check('первые 20 карточек оформлены описаниями и обложками Steam',await evaluate('[...document.querySelectorAll(".game-card")].slice(0,20).every(card=>!card.querySelector(".game-card-description").hidden && card.querySelector("img").src.includes("steamstatic.com"))'));
  await waitFor('document.querySelector(".game-card img").complete && document.querySelector(".game-card img").naturalWidth>0');
  check('обложка Steam действительно загружается',await evaluate('document.querySelector(".game-card .art-label").textContent==="Обложка Steam"'));
  // Реальный отказ внешней сети не должен оставлять сломанную картинку.
  await call('Network.setBlockedURLs',{urls:['*steamstatic.com/*']});
  await call('Network.setCacheDisabled',{cacheDisabled:true});
  await go('catalog.html','document.querySelectorAll(".game-card").length===24');
  await waitFor('document.querySelector(".game-card img").src.endsWith("city-library.svg") && document.querySelector(".game-card img").complete && document.querySelector(".game-card img").naturalWidth>0');
  check('без Steam CDN показана локальная иллюстрация и честная подпись',await evaluate('document.querySelector(".game-card .art-label").textContent==="Иллюстрация"'));
  await call('Network.setBlockedURLs',{urls:[]});await call('Network.setCacheDisabled',{cacheDisabled:false});
  await go('catalog.html','document.querySelectorAll(".game-card").length===24');
  await evaluate('document.querySelector(".page-main > button").click()');await waitFor('document.querySelectorAll(".game-card").length===48');check('загрузка следующей страницы');
  await evaluate('document.querySelector("#game-search").value="Hogwarts Legacy";document.querySelector("#game-search").dispatchEvent(new Event("input"))');await waitFor('document.querySelectorAll(".game-card").length===1 && document.querySelector(".card-title").textContent==="Hogwarts Legacy"');check('поиск каталога');
  await evaluate('document.querySelector("#genre-filter").value="Гонки";document.querySelector("#genre-filter").dispatchEvent(new Event("change"))');await waitFor('!document.querySelector("[data-empty-catalog]").hidden');check('совместный фильтр и пустое состояние');
  await evaluate('document.querySelector("[data-reset-filters]").click()');await waitFor('document.querySelectorAll(".game-card").length===24');check('сброс фильтров');
  for(const width of [320,375,768,1440]){await resize(width);check('каталог без горизонтальной прокрутки '+width,await evaluate('document.documentElement.scrollWidth<=innerWidth'));}
  await evaluate('document.querySelector(\'.game-card a[href="game.html?id=hogwarts-legacy"]\').click()');
  await waitFor('location.search==="?id=hogwarts-legacy" && document.querySelector(".pc-form")');
  check('из каталога открывается форма без поля игры',await evaluate('document.querySelector("[data-game-title]").textContent==="Hogwarts Legacy" && !document.querySelector("[name=game]")'));
  await selectChoice('cpu',cpuId('Intel Core i5-12400F'));
  await selectChoice('gpu',model.gpu_id);await ready();
  await change('ram',16);await change('resolution','1920x1080');await change('preset','high');await submit();
  check('форма считает FPS для открытой игры',await fps()>0 &&
    await evaluate('document.querySelector(".result-source").href.includes("hogwarts-legacy")'));
  const games=db.prepare('SELECT name,slug FROM games WHERE featured=1 ORDER BY id').all();
  for(const game of games){
    await go('game.html?id='+game.slug,'document.querySelector(".pc-form")');
    check('страница '+game.slug,await evaluate('!document.querySelector("[name=game]") && document.querySelector("[data-game-title]").textContent==='+JSON.stringify(game.name)));
  }
  const library=db.prepare('SELECT name,slug FROM games WHERE library_rank IS NOT NULL AND featured=0 ORDER BY library_rank').all();
  for(const game of library){
    await go('game.html?id='+game.slug,'document.querySelector(".pc-form")');
    check('новая карточка '+game.slug,await evaluate('!document.querySelector("[name=game]") && document.querySelector("[data-game-title]").textContent==='+JSON.stringify(game.name)+' && !document.querySelector("[data-game-credits]").hidden && document.querySelector("[data-game-source]").href.startsWith("https://store.steampowered.com/app/")'));
  }
  for(const width of [320,375,768,1440]){await resize(width);check('страница игры без горизонтальной прокрутки '+width,await evaluate('document.documentElement.scrollWidth<=innerWidth'));}
  await go('game.html?id=unknown','!document.querySelector("[data-game-not-found]").hidden');check('неизвестная игра обработана');

  await call('Emulation.setTouchEmulationEnabled',{enabled:true});await call('Emulation.setDeviceMetricsOverride',{width:375,height:900,deviceScaleFactor:1,mobile:true});
  await go('index.html','document.querySelector("form")');
  for(const name of ['gpu','game']){
    const id=name==='gpu'?model.gpu_id:2;
    await typeChoice(name,name==='gpu'?'RTX 4070':'Control');
    const point=await evaluate(`(()=>{const r=document.querySelector('#${name}-suggestions [data-model-id="${id}"]').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    check('подсказки '+name+' в видимой области',point.y>0&&point.y<900);
    await call('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});await call('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await waitFor(`document.querySelector('[name="${name}"]').dataset.choiceId==='${id}'`);check(name+' выбирается касанием');
  }
  await call('Emulation.setTouchEmulationEnabled',{enabled:false});await resize(1440);await go('index.html','document.querySelector("form")');await setForm(model);await change('resolution','2560x1440');await submit();
  for(const width of [1440,375]){
    await resize(width);await evaluate('document.activeElement?.blur();scrollTo({top:0,behavior:"instant"});Promise.all([...document.images].map(image=>{image.loading="eager";return image.decode().catch(()=>{});}))');
    const shot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true});await writeFile(join(artifacts,'forecast-'+width+'.png'),Buffer.from(shot.data,'base64'));
  }
  for(const width of [1440,375]){
    await resize(width);await go('catalog.html','document.querySelectorAll(".game-card").length===24');
    await evaluate('Promise.all([...document.images].slice(0,6).map(image=>{image.loading="eager";return image.decode().catch(()=>{});}))');
    const shot=await call('Page.captureScreenshot',{format:'png'});await writeFile(join(artifacts,'library-'+width+'.png'),Buffer.from(shot.data,'base64'));
  }
  if (checkPages) {
    checkingStaticSite = true;
    await call('Network.setBlockedURLs',{urls:[base+'/api/*']});
    const pages = pagesPrefix.slice(1);
    await go(pages + '/index.html', 'document.querySelector(".pc-form") && document.querySelectorAll(".game-card").length === 6');
    check('главная на Pages показывает форму, результаты и подборку игр', await evaluate(`
      document.querySelectorAll('input[role="combobox"]').length === 3 &&
      !document.querySelector('[data-pc-form] a') && !document.querySelector('[data-results]').hidden
    `));
    await selectPublished('game', 'Control');
    await selectPublished('cpu', 'AMD Ryzen 9 9950X3D');
    await selectPublished('gpu', 'NVIDIA GeForce GTX 1650');
    await ready();
    await change('ram', 12);
    await change('resolution', '2560x1440');
    await change('preset', 'high');
    await change('ramProfile', 'ddr4-2666');
    await submit();
    const qhdFps = await fps();
    check('на Pages конфигурация из формы даёт прогноз по источнику', qhdFps > 0 && await evaluate(`
      document.querySelector('.result-source').href.includes('pcgamebenchmarks.com') &&
      document.querySelector('[data-result-message]').textContent.includes('DDR4-2666')
    `));
    await selectPublished('game', 'Cyberpunk 2077');
    await ready();
    await submit();
    check('после смены игры на Pages берутся её данные', await fps() > 0 && await fps() !== qhdFps && await evaluate(`
      document.querySelector('.result-source').href.includes('cyberpunk')
    `));
    await selectPublished('game', 'Control');
    await ready();
    await change('resolution', '3840x2160');
    await submit();
    check('возврат к первой игре и выбор 4K пересчитывают FPS на Pages', await fps() > 0 && await fps() < qhdFps);

    await go(pages + '/catalog.html', 'document.querySelectorAll(".game-card").length === 24');
    await evaluate('document.querySelector(".page-main > button").click()');
    await waitFor('document.querySelectorAll(".game-card").length === 48');
    check('каталог Pages загружает следующую страницу');
    await evaluate(`(() => {
      const search = document.querySelector('#game-search');
      search.value = 'GTA 5';
      search.dispatchEvent(new Event('input'));
    })()`);
    await waitFor('document.querySelector(".card-title")?.textContent === "Grand Theft Auto V Legacy"');
    await evaluate(`(() => {
      const genre = document.querySelector('#genre-filter');
      genre.value = 'Гонки';
      genre.dispatchEvent(new Event('change'));
    })()`);
    await waitFor('!document.querySelector("[data-empty-catalog]").hidden');
    check('поиск GTA 5 и фильтр жанра работают на Pages');
    await evaluate('document.querySelector("[data-reset-filters]").click()');
    await waitFor('document.querySelectorAll(".game-card").length === 24');
    await evaluate('document.querySelector(\'.game-card a[href="game.html?id=hogwarts-legacy"]\').click()');
    await waitFor('document.querySelector("[data-game-title]")?.textContent === "Hogwarts Legacy" && document.querySelector(".pc-form")');
    check('страница игры на Pages открывается с обложкой и формой для этой игры', await evaluate(`
      !document.querySelector('[data-game-content]').hidden &&
      document.querySelector('[data-game-image]').src.includes('steamstatic.com') &&
      !document.querySelector('[name="game"]')
    `));
    await selectPublished('cpu', 'AMD Ryzen 9 9900X');
    await selectPublished('gpu', 'NVIDIA GeForce RTX 5090');
    await ready();
    await change('ram', 32);
    await change('resolution', '1920x1080');
    await change('preset', 'ultra');
    await change('ramProfile', 'ddr5-4800');
    await submit();
    check('на странице игры Pages доступен расчёт по опорным тестам RAM', await fps() === 155);
    await change('ramProfile', 'ddr5-6000');
    await submit();
    check('смена скорости RAM в форме Pages меняет результат', await fps() === 185);
    check('страницы на Pages обходятся без запросов к серверному API', !pagesRequests.some(url => new URL(url).pathname.includes('/api/')));
    check('браузер подгружает только нужные группы оценок', pagesRequests.some(url => url.includes('/forecast/games-')) &&
      new Set(pagesRequests.filter(url => url.includes('/forecast/games-'))).size < 4);
    checkingStaticSite = false;
    await call('Network.setBlockedURLs',{urls:[]});
  }
  check('нет ошибок JavaScript и публичных ресурсов',errors.length===0);
  await writeFile(join(artifacts,'browser-report.json'),JSON.stringify({checks,passed:true,errors,measuredBenchmarkId:measured.id,modelBenchmarkId:model.id},null,2));
  console.log('BROWSER CHECKS PASSED: '+checks);
} finally {
  socket?.close();chrome.kill();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));db.close();await sleep(500);
  // Проверяем абсолютный путь перед удалением только собственного временного профиля.
  const tempRoot=resolve(tmpdir())+sep;
  if(!resolve(profile).startsWith(tempRoot)||!profile.includes('framescope-browser-'))throw Error('Небезопасный путь профиля');
  await rm(profile,{recursive:true,force:true,maxRetries:4,retryDelay:300}).catch(()=>{});
}
