import { showRequirements } from './requirements.js';

const confidenceLabels={high:'Высокая',medium:'Средняя',low:'Низкая'};

export function resetResult(message='Выбери конфигурацию, чтобы получить оценку производительности.'){
  document.querySelectorAll('.metric strong').forEach(node=>node.firstChild.textContent='— ');
  document.querySelector('[data-result-state]').textContent='Ожидает расчёта';
  document.querySelector('[data-result-message]').textContent=message;
  document.querySelector('[data-results]').classList.remove('result-selected');
  const summary=document.querySelector('[data-result-summary]');
  summary.replaceChildren();const title=document.createElement('p');title.className='result-summary-title';title.textContent='Основа оценки';
  const note=document.createElement('p');note.textContent='Бенчмарк или прогноз появится после расчёта.';summary.append(title,note);
  showRequirements();
}

export function showResult(data){
  const estimated=data.resultType==='estimated';
  const format=value=>value===null?'—':new Intl.NumberFormat('ru-RU',{maximumFractionDigits:estimated?0:2}).format(value);
  [data.averageFps,data.onePercentLow,data.gpuUsage,data.cpuUsage].forEach((value,index)=>{
    document.querySelectorAll('.metric strong')[index].firstChild.textContent=(index===0&&estimated?'≈ ':'')+format(value)+' ';
  });
  document.querySelector('[data-result-state]').textContent=data.label;document.querySelector('[data-results]').classList.add('result-selected');
  const summary=document.querySelector('[data-result-summary]');summary.replaceChildren();
  const confidence=document.createElement('p');confidence.className='result-confidence';confidence.textContent='Уверенность: '+confidenceLabels[data.confidence];
  const explanation=document.createElement('p');explanation.className='result-explanation';explanation.textContent=data.explanation;
  const cpu=document.createElement('p');cpu.className='result-confidence result-cpu';
  const cpuLabels={'matched-system':'CPU: совпадает с тестом','game-test':'CPU: игровой тест','gaming-index-estimate':'CPU: приблизительно','not-estimated':'CPU: нет основы',
    'gta-neighbors':'CPU: учтён по тестам Overclockers'};
  cpu.textContent=cpuLabels[data.cpuAssessment?.method]??(data.cpuConsidered?'CPU: учтён':'CPU: не оценён');
  summary.append(confidence,cpu,explanation);
  const message=document.querySelector('[data-result-message]');message.replaceChildren();
  const source=document.createElement('a');Object.assign(source,{className:'result-source',href:data.sourceUrl,target:'_blank',rel:'noopener noreferrer',textContent:'Источник: '+data.sourceName});
  const license=document.createElement('span');license.className='result-source-note';license.textContent=' · '+data.source.license;
  const limitation=document.createElement('span');limitation.className='result-short-note';
  const cpuNote=data.pilot ? (data.ramConsidered?'Объём RAM совпадает с тестом.':'Поправки на объём RAM нет.') : data.cpuConsidered
    ? data.ramConsidered?'CPU и объём RAM совпадают с основой.':'CPU учтён экспериментально. Влияние объёма RAM не оценено.'
    : 'Влияние CPU и объёма RAM не оценено.';
  limitation.textContent=cpuNote+' '+(estimated?'Ориентир, не гарантия FPS.':'Результат тестовой системы.');
  message.append(source,license,limitation);
  const memory = data.memoryAssessment;
  if (memory) {
    const note = document.createElement('span');
    note.className = 'result-short-note';
    const profile = memory.profile.toUpperCase();
    if (memory.status === 'estimated') {
      const factor = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 }).format(memory.factor);
      note.textContent = `${profile} · поправка ×${factor} к ${memory.referenceFps} FPS из теста ${memory.referenceProfile.toUpperCase()}.`;
    } else if (memory.status === 'published-measurement') {
      note.textContent = `${profile} · показан результат опубликованного замера без поправки к FPS.`;
    } else {
      note.textContent = `${profile} · скорость памяти не учтена. Для этих условий нет подходящей пары тестов.`;
    }
    message.append(note);
  }
  if(data.cpuAssessment?.source){
    const cpuSource=document.createElement('a');Object.assign(cpuSource,{className:'result-source result-cpu-source',href:data.cpuAssessment.source.url,target:'_blank',rel:'noopener noreferrer',textContent:'Основа CPU: '+data.cpuAssessment.source.name});
    message.append(cpuSource);
  }
  // Метаданные остаются доступны для проверки результата, но не занимают основной экран.
  const details=document.createElement('details');details.className='result-method';
  const toggle=document.createElement('summary');toggle.textContent='Как получен результат';
  const text=document.createElement('p');text.textContent=data.limitations.join(' ');
  const date=document.createElement('p');date.textContent=(data.pilot?'Публикация: '+data.pilot.publishedAt:'Тест: '+(data.conditions.measuredAt??'дата не указана'))+' · версия игры: '+(data.conditions.gameVersion??'не указана')+'.';
  details.append(toggle,text,date);message.append(details);
  if (data.gpuAssessment) {
    const { model, score, references, index, scoreReference } = data.gpuAssessment;
    const number = new Intl.NumberFormat('ru-RU');
    const paragraph = document.createElement('p');
    const link = document.createElement('a');
    Object.assign(link, { className:'result-source', href:index.url, target:'_blank', rel:'noopener noreferrer', textContent:'Индекс G3D Mark' });
    paragraph.append(link, ` для ${model} — ${number.format(score)} баллов.`);
    if (scoreReference) {
      const reference = document.createElement('a');
      Object.assign(reference, { className:'result-source', href:scoreReference.url, target:'_blank', rel:'noopener noreferrer', textContent:scoreReference.model });
      paragraph.append(' Индекс взят по ', reference, '.');
    }
    const list = document.createElement('ul');
    list.className = 'result-reference-list';
    for (const reference of references) {
      const item = document.createElement('li');
      item.textContent = `${reference.model} — ${number.format(reference.score)} баллов и ${reference.averageFps} FPS по оценке источника.`;
      list.append(item);
    }
    details.append(paragraph,list);
  }
  if (data.pilot) {
    const runs = document.createElement('ul');
    runs.className = 'pilot-runs result-reference-list';
    for (const run of data.pilot.runs) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      Object.assign(link, { className:'result-source', href:run.sourceUrl, target:'_blank', rel:'noopener noreferrer',
        textContent:`${run.cpu} / ${run.gpu} (${run.details.vramMb / 1024} ГБ VRAM) / ${run.ramGb} ГБ RAM — ${run.averageFps} FPS, серия ${run.series.toUpperCase()}` });
      item.append(link);
      runs.append(item);
    }
    const settings = document.createElement('p');
    settings.textContent = 'DirectX 11, FXAA, очень высокие текстуры и стандартное качество травы. Полные настройки и стенд есть в обзоре.';
    details.append(runs,settings);
    if (data.pilot.index) {
      const { name, url, target, lower, upper } = data.pilot.index;
      const comparison = document.createElement('p');
      const indexLink = document.createElement('a');
      Object.assign(indexLink, { className:'result-source', href:url, target:'_blank', rel:'noopener noreferrer', textContent:name });
      const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
      comparison.append(`Индекс выбранной модели — ${number.format(target)}. У двух моделей из тестов — ${number.format(lower)} и ${number.format(upper)}. `, indexLink);
      details.append(comparison);
    }
  }
  if(data.cpuAssessment?.reference){
    const cpuBasis=document.createElement('p');
    cpuBasis.textContent=`CPU-основа: ${data.cpuAssessment.reference.cpu}, ${data.cpuAssessment.reference.gpu}, ${data.cpuAssessment.reference.averageFps} FPS. Условия источника: ${data.cpuAssessment.reference.settings}. Публикация: ${data.cpuAssessment.source.publishedAt??'дата не указана'}.`;
    details.append(cpuBasis);
  }
  showRequirements(data.requirements);
}
