let videoDialog = null;
function closeVideoEditor() { videoDialog?.close(); }

function formatVideoTime(time) {
  const [whole,fraction]=time.toFixed(3).split('.');
  const seconds=Number(whole), decimals=fraction.replace(/0+$/,'');
  return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')+(decimals ? ','+decimals : '');
}
function parseVideoTime(value) {
  const parts=/^(?:(\d+):)?(\d+(?:[.,]\d+)?)$/.exec(value.trim());
  if (!parts) return NaN;
  const [,minutes,secondsText]=parts, seconds=Number(secondsText.replace(',','.'));
  return minutes===undefined || seconds<60 ? Number(minutes??0)*60+seconds : NaN;
}
function videoSelection(duration,start,end) {
  if (![duration,start,end].every(Number.isFinite) || start<0 || end<=start || end>duration) return null;
  return {start,end,length:end-start};
}
function videoGifFrames(length) {
  const ticks=Math.max(2,Math.round(length*100));
  const count=Math.min(2400,Math.max(1,Math.floor((ticks+8)/10)));
  return Array.from({length:count},(_,i)=>{
    const start=Math.round(i*ticks/count);
    return {time:start/100,delay:10*(Math.round((i+1)*ticks/count)-start)};
  });
}
function videoRecorderFormat(type) {
  if (!globalThis.MediaRecorder) return null;
  const candidates=type==='video/mp4' ? [
    'video/mp4;codecs=avc1,mp4a.40.2','video/mp4','video/webm;codecs=vp8,opus','video/webm'
  ] : ['video/webm;codecs=vp8,opus','video/webm'];
  return candidates.find(t=>MediaRecorder.isTypeSupported(t)) ?? null;
}
function waitVideoEvent(video,event,signal) {
  const guard=AbortSignal.any([signal,AbortSignal.timeout(15000)]);
  return new Promise((resolve,reject)=>{
    const finish=(error)=>{
      video.removeEventListener(event,ready);
      video.removeEventListener('error',fail);
      guard.removeEventListener('abort',cancel);
      if (error) reject(error); else resolve();
    };
    const ready=()=>finish();
    const fail=()=>finish(Error(tr('Браузер не смог прочитать видео. Проверь файл и его кодек.')));
    const cancel=()=>finish(guard.reason.name==='TimeoutError' ? Error(tr('Видео не ответило за 15 секунд. Попробуй другой файл.')) : guard.reason);
    if (guard.aborted) {cancel();return;}
    if (video.error) {fail();return;}
    video.addEventListener(event,ready);
    video.addEventListener('error',fail);
    guard.addEventListener('abort',cancel,{once:true});
  });
}
async function seekEditorVideo(video,time,signal) {
  signal.throwIfAborted();
  if (video.currentTime===time && !video.seeking) return;
  const seeked=waitVideoEvent(video,'seeked',signal);
  video.currentTime=time;
  await seeked;
}
async function playEditorVideo(video,range,signal,report=()=>{}) {
  await video.play();
  let lastTime=video.currentTime, lastMove=performance.now();
  while (!video.ended && video.currentTime<range.end) {
    signal.throwIfAborted();
    if (video.error || performance.now()-lastMove>15000) throw Error(tr('Воспроизведение прервалось. Попробуй ещё раз.'));
    if (video.paused) return;
    report((video.currentTime-range.start)/range.length);
    await new Promise(resolve=>setTimeout(resolve,25));
    if (video.currentTime!==lastTime) {lastTime=video.currentTime;lastMove=performance.now();}
  }
}
async function encodeVideoClip(video,range,format,signal,report) {
  await seekEditorVideo(video,range.start,signal);
  const budget=maxMedia*8*.8/range.length;
  if (budget<180000) throw Error(tr('Фрагмент слишком длинный для лимита %1 МиБ. Выбери более короткий.',maxMediaMiB));
  const muted=video.muted;
  const stream=video.captureStream();
  let recorder;
  try {
    const bitsPerSecond=Math.floor(Math.min(budget,10000000,Math.max(1500000,video.videoWidth*video.videoHeight*4)));
    recorder=new MediaRecorder(stream,{mimeType:format,bitsPerSecond});
    let data, failure;
    const stopped=new Promise(resolve=>{recorder.onstop=resolve;});
    recorder.ondataavailable=(event)=>{data=event.data;};
    recorder.onerror=(event)=>{failure=event.error || Error(tr('Не удалось записать фрагмент.'));};
    video.muted=true;
    // Without a timeslice Chromium finalizes the duration and seek index.
    recorder.start();
    await playEditorVideo(video,range,signal,(value)=>{if(failure) throw failure;report(value);});
    if (recorder.state!=='inactive') recorder.stop();
    await stopped;
    signal.throwIfAborted();
    if (failure) throw failure;
    if (!data?.size) throw Error(tr('Видео не записалось. Выбери более длинный фрагмент.'));
    return data.slice(0,data.size,format.split(';')[0]);
  } finally {
    if (recorder && recorder.state!=='inactive') recorder.stop();
    video.pause(); video.muted=muted;
    stream.getTracks().forEach(track=>track.stop());
  }
}
async function encodeVideoGif(video,range,signal,report) {
  const scale=Math.min(1,480/Math.max(video.videoWidth,video.videoHeight));
  const frame=create('canvas');
  frame.width=Math.max(1,Math.round(scale*video.videoWidth));
  frame.height=Math.max(1,Math.round(scale*video.videoHeight));
  const ctx=frame.getContext('2d',{alpha:false,willReadFrequently:true});
  const encoder=gifenc.GIFEncoder(), frames=videoGifFrames(range.length);
  for (const [index,frameTime] of frames.entries()) {
    await seekEditorVideo(video,range.start+frameTime.time,signal);
    signal.throwIfAborted();
    ctx.drawImage(video,0,0,frame.width,frame.height);
    const pixels=ctx.getImageData(0,0,frame.width,frame.height).data;
    const indexed=GIFTrimCore.indexedPixels(pixels,false,gifenc);
    encoder.writeFrame(indexed.index,frame.width,frame.height,{palette:indexed.palette,delay:frameTime.delay,repeat:0});
    if (encoder.bytesView().length>maxMedia) throw Error(tr('GIF больше %1 МиБ. Выбери более короткий фрагмент.',maxMediaMiB));
    report((index+1)/frames.length);
  }
  encoder.finish();
  return new Blob([encoder.bytesView()],{type:'image/gif'});
}

async function openVideoEditor(step,trigger) {
  if (busy || videoDialog?.open || !step.media?.type.startsWith('video/')) return;
  if (!globalThis.HTMLDialogElement?.prototype.showModal || !globalThis.AbortSignal?.any) {
    status(tr('Для редактирования видео нужен актуальный браузер.'),true);return;
  }
  const source=step.media, url=mediaUrl(source.key);
  if (!url) {status(tr('Не нашёл исходное видео. Прикрепи файл заново.'),true);return;}
  const dialog=create('dialog','gif-trim video-editor');
  const title=create('h2',null,tr('Редактирование видео'));
  title.id='video-editor-title'; dialog.setAttribute('aria-labelledby',title.id);
  const video=create('video','gif-preview');
  video.controls=true; video.playsInline=true; video.preload='auto';
  video.setAttribute('aria-label',tr('Предпросмотр видео'));
  const fields=create('div','video-range');
  function timeField(key,name) {
    const field=create('div','field'), label=create('label','field-label',name);
    const controls=create('div','video-time-controls'), input=create('input');
    input.id='video-editor-'+key; label.htmlFor=input.id;
    input.placeholder=tr('М:СС'); input.spellcheck=false;
    input.setAttribute('aria-describedby','video-editor-status');
    let shown='', exact=NaN;
    // Keep the original timestamp until the author edits the displayed value.
    const readTime=()=>input.value===shown ? exact : parseVideoTime(input.value);
    function setTime(time) {
      exact=time; shown=input.value=formatVideoTime(time);
    }
    const fromPlayhead=button(tr('С плейхэда'),()=>{
      if (playback) stopPreview();
      setTime(video.currentTime); update();
    },'button video-playhead');
    fromPlayhead.setAttribute('aria-label',tr('С плейхэда: %1',name.toLowerCase()));
    function commitTime(seek) {
      if (input.value===shown || !selection()) return;
      setTime(readTime());
      if (seek) video.currentTime=exact;
    }
    input.addEventListener('input',()=>{stopPreview();update();});
    // A click on a playhead button must not seek to the field losing focus.
    input.addEventListener('blur',(event)=>commitTime(!event.relatedTarget?.matches('.video-playhead')));
    input.addEventListener('keydown',(event)=>{if (event.key==='Enter') commitTime(true);});
    controls.append(input,fromPlayhead); field.append(label,controls); fields.append(field);
    return {input,fromPlayhead,readTime,setTime};
  }
  const start=timeField('start',tr('Начало')), end=timeField('end',tr('Конец'));
  const info=create('p','hint',tr('Загружаю видео…'));
  info.id='video-editor-status'; info.setAttribute('role','status');
  const progress=create('progress');
  progress.hidden=true;progress.max=1;progress.setAttribute('aria-label',tr('Готовность фрагмента'));
  const buttons=create('div','inline-actions');
  const preview=button(tr('Смотреть фрагмент'),showPreview), trim=button(tr('Обрезать видео'),()=>apply(false),'button primary');
  const gif=button(tr('Сделать GIF'),()=>apply(true)), close=button(tr('Отмена'),()=>dialog.close(),'button subtle');
  const lifetime=new AbortController(), signal=lifetime.signal;
  let playback, duration=NaN, format, working=false, committing=false;
  const ext=()=>format?.startsWith('video/mp4') ? 'mp4' : 'webm';
  const selection=()=>videoSelection(duration,start.readTime(),end.readTime());
  function stopPreview() {
    playback?.abort(); playback=null; video.pause(); preview.textContent=tr('Смотреть фрагмент');
  }
  function update() {
    const range=selection();
    for (const {input,fromPlayhead} of [start,end]) input.disabled=fromPlayhead.disabled=working || !Number.isFinite(duration);
    preview.disabled=gif.disabled=working || !range;
    trim.disabled=working || !format || !range || range.length<.1;
    trim.textContent=format ? tr('Обрезать видео · %1',ext().toUpperCase()) : tr('Обрезать видео');
    if (!Number.isFinite(duration)) return;
    info.textContent=!range ? tr('Укажи начало и конец в формате М:СС, от 0:00 до %1.',formatVideoTime(duration)) :
      tr('Фрагмент: %1. %2',formatVideoTime(range.length),!format ? tr('Запись видео недоступна в этом браузере. Можно сделать GIF.') :
        range.length<.1 ? tr('Для видео выбери не менее 0,1 с.') : tr('GIF будет без звука.'));
  }
  async function showPreview() {
    if (playback) {stopPreview();return;}
    const range=selection(); if (!range || working) return;
    const playing=new AbortController();
    playback=playing; preview.textContent=tr('Пауза');
    try {
      await seekEditorVideo(video,range.start,playing.signal);
      await playEditorVideo(video,range,playing.signal);
    } catch(error) {if (!playing.signal.aborted) info.textContent=error.message;}
    finally {if (playback===playing) stopPreview();}
  }
  async function apply(asGif) {
    const range=selection();
    if (working || !range || (!asGif && trim.disabled)) return;
    stopPreview(); setBusy(true); working=true; video.controls=false; update();
    progress.value=0; progress.hidden=false;
    info.textContent=asGif ? tr('Собираю GIF…') : tr('Записываю фрагмент. Это займёт примерно %1…',formatVideoTime(range.length));
    let message;
    try {
      const report=(value)=>{progress.value=value;};
      const result=asGif ? await encodeVideoGif(video,range,signal,report) : await encodeVideoClip(video,range,format,signal,report);
      signal.throwIfAborted();
      if (result.size>maxMedia) throw Error(tr('Результат больше %1 МиБ. Выбери более короткий фрагмент.',maxMediaMiB));
      const extension=asGif ? 'gif' : ext();
      const name=(source.name || 'Видео').replace(/\.(mp4|webm)$/i,'').slice(0,100)+'-фрагмент.'+extension;
      committing=true; close.disabled=true; info.textContent=tr('Сохраняю файл в браузере…');
      await storeOfflineStepMedia(step,result,name,extension);
      const index=draft.steps.indexOf(step);
      dialog.close(); setBusy(false); render();
      main.querySelectorAll('.step-editor')[index]?.querySelector(asGif ? '.gif-trim-trigger' : '.video-editor-trigger')?.focus({preventScroll:true});
      status(tr('%1 Сохрани урок, чтобы оставить результат.',asGif ? tr('GIF готова.') : tr('Видео обрезано.')));
    } catch(error) {
      message=error.message || tr('Не удалось обработать видео.');
      if (!asGif && format?.startsWith('video/mp4') && ['NotSupportedError','EncodingError'].includes(error.name)) {
        format=videoRecorderFormat('video/webm');
        if (format) message=tr('Браузер не записал MP4. Попробуй сохранить фрагмент в WebM.');
      }
    } finally {
      setBusy(false); working=committing=false;
      if (dialog.open) {
        video.controls=true; close.disabled=false; progress.hidden=true; update();
        if (message) info.textContent=message;
      }
    }
  }
  buttons.append(preview,trim,gif,close);
  dialog.append(title,video,fields,info,progress,buttons);
  close.autofocus=true; update();
  dialog.addEventListener('cancel',(event)=>{if (committing) event.preventDefault();});
  dialog.addEventListener('close',()=>{
    lifetime.abort(); stopPreview(); video.removeAttribute('src'); video.load(); dialog.remove();
    if (videoDialog===dialog) videoDialog=null;
    if (trigger.isConnected) trigger.focus({preventScroll:true});
  },{once:true});
  videoDialog=dialog;
  document.body.append(dialog); dialog.showModal();
  try {
    const ready=waitVideoEvent(video,'loadeddata',signal);
    video.src=url;
    await ready;
    // Older WebM recordings may not report their duration until seeking to EOF.
    if (!Number.isFinite(video.duration)) {
      await seekEditorVideo(video,1e6,signal);
      await seekEditorVideo(video,0,signal);
    }
    if (!Number.isFinite(video.duration) || video.duration<=0 || !video.videoWidth) throw Error(tr('Не удалось определить длительность видео.'));
    duration=video.duration;
    start.setTime(0); end.setTime(duration);
    if (typeof video.captureStream==='function') format=videoRecorderFormat(source.type);
    update();
  } catch(error) {if (dialog.open) info.textContent=error.message;}
}
