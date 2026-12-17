
let gifDialog = null;
function closeGifTrim() { gifDialog?.close(); }

async function openGifTrim(step, trigger) {
  if (busy || gifDialog?.open || step.media?.type !== 'image/gif') return;
  if (!globalThis.ImageDecoder || !globalThis.HTMLDialogElement?.prototype.showModal) {
    status(tr('Для обрезки GIF открой этот файл в актуальном Chrome или Edge.'),true); return;
  }
  const source = step.media;
  const dialog = create('dialog','gif-trim');
  gifDialog = dialog;
  const title = create('h2',null,tr('Обрезка GIF'));
  title.id = 'gif-trim-title';
  dialog.setAttribute('aria-labelledby',title.id);
  const info = create('p','hint',tr('Читаю GIF…'));
  info.setAttribute('role','status');
  const frame = create('canvas','gif-preview');
  frame.setAttribute('aria-label',tr('Предпросмотр выбранного кадра'));
  frame.hidden = true;
  const controls = create('div','gif-controls'), actionsRow = create('div','inline-actions');
  const close = button(tr('Отмена'),()=>dialog.close(),'button subtle');
  close.autofocus = true;
  actionsRow.append(close);
  dialog.append(title,frame,controls,info,actionsRow);
  document.body.append(dialog);
  dialog.showModal();
  let decoder, timer, stripObserver, playRevision = 0, drawRevision = 0, saving = false, play;
  function stop() {
    ++playRevision; clearTimeout(timer);
    if (play) play.textContent = tr('Предпросмотр');
  }
  dialog.addEventListener('cancel',(event)=>{ if (saving) event.preventDefault(); });
  dialog.addEventListener('close',()=>{
    stop(); ++drawRevision; stripObserver?.disconnect(); decoder?.close(); dialog.remove();
    if (gifDialog===dialog) gifDialog = null;
    if (trigger?.isConnected) trigger.focus({preventScroll:true});
  },{once:true});
  try {
    const blob = await localMediaBlob(source.key);
    if (!(blob instanceof Blob)) throw Error(tr('Не нашёл исходный файл. Для GIF из репозитория запусти npm run author.'));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (!dialog.open) return;
    const gif = GIFTrimCore.readGif(bytes);
    if (gif.frames.length < 2) throw Error(tr('В этой GIF только один кадр. Обрезать нечего.'));
    if (gif.width * gif.height > 8300000) throw Error(tr('Кадр слишком большой для предпросмотра.'));
    decoder = new ImageDecoder({data:bytes,type:'image/gif',preferAnimation:true});
    await decoder.tracks.ready;
    if (!dialog.open) return;
    if (decoder.tracks.selectedTrack.frameCount !== gif.frames.length) throw Error(tr('Браузер прочитал не все кадры. Попробуй другой GIF.'));
    const offsets = [0];
    for (const f of gif.frames) offsets.push(offsets.at(-1)+f.previewDelay);
    const time = new Intl.NumberFormat(manualLanguage,{minimumFractionDigits:2,maximumFractionDigits:2});
    const fmt = (ms) => tr('%1 с',time.format(ms/1000));

    let first = 0, last = gif.frames.length-1;
    const total = gif.frames.length;
    const times = create('div','gif-times'), from = create('span'), to = create('span');
    times.append(from,to);
    const track = create('div','gif-track'), ruler = create('div','gif-ruler');
    const strip = create('div','gif-strip');
    strip.setAttribute('aria-hidden','true');
    const keep = create('div','gif-kept'), cutBefore = create('div','gif-cut gif-cut-before');
    const cutAfter = create('div','gif-cut gif-cut-after'), cursor = create('div','gif-cursor');
    const start = grip('start',tr('Начало')), end = grip('end',tr('Конец'));
    ruler.append(strip,cutBefore,cutAfter,keep,cursor,start,end);
    track.append(ruler);
    controls.append(times,track);
    const context = frame.getContext('2d');
    const scale = Math.min(1,720/gif.width,380/gif.height);
    frame.width = Math.max(1,Math.round(gif.width*scale));
    frame.height = Math.max(1,Math.round(gif.height*scale));
    frame.hidden = false;

    function grip(kind,label) {
      const handle = create('button','gif-grip gif-grip-'+kind);
      handle.type='button';
      handle.setAttribute('role','slider');
      handle.setAttribute('aria-label',label);
      handle.setAttribute('aria-orientation','horizontal');
      handle.title = label;
      const value = () => kind==='start' ? first : last+1;

      let drag;
      const release = () => { drag?.abort(); drag=null; };
      dialog.addEventListener('close',release,{once:true});
      handle.addEventListener('pointerdown',(event)=>{
        if (handle.disabled || !event.isPrimary || event.button!==0) return;
        const box=ruler.getBoundingClientRect();
        if (!box.width) return;
        release();
        const pointer=event.pointerId, offset=event.clientX-box.left-value()/total*box.width;
        drag=new AbortController();
        const opts={signal:drag.signal,capture:true};
        window.addEventListener('pointermove',(move)=>{
          if (move.pointerId!==pointer || handle.disabled) return;
          const {left,width}=ruler.getBoundingClientRect();
          if (width) change(kind,Math.round((move.clientX-offset-left)*total/width));
        },opts);
        for (const type of ['pointerup','pointercancel']) window.addEventListener(type,(up)=>{
          if (up.pointerId===pointer) release();
        },opts);
        window.addEventListener('blur',release,{signal:drag.signal});
        handle.focus({preventScroll:true});
        event.preventDefault();
      });
      handle.addEventListener('keydown',(event)=>{
        const movement = {ArrowLeft:-1,ArrowDown:-1,ArrowRight:1,ArrowUp:1,PageDown:-10,PageUp:10}[event.key];
        if (movement!==undefined || event.key==='Home' || event.key==='End') {
          event.preventDefault();
          change(kind,event.key==='Home' ? 0 : event.key==='End' ? total : value()+movement);
        }
      });
      return handle;
    }
    let tileCount = 0, tileRevision = 0;
    async function fillStrip() {
      if (saving || !dialog.open) return;
      const count = Math.max(2,Math.min(total,14,Math.floor(ruler.clientWidth/52)));
      if (count===tileCount) return;
      tileCount=count;
      const revision=++tileRevision;
      strip.style.setProperty('--tiles',count);
      const tiles=Array.from({length:count},()=>create('canvas'));
      strip.replaceChildren(...tiles);
      for (const [i,tile] of tiles.entries()) {
        if (!dialog.open || saving || revision!==tileRevision) return;
        const index=Math.round(i*(total-1)/(count-1));
        let image;
        try {
          ({image}=await decoder.decode({frameIndex:index}));
          if (!dialog.open || revision!==tileRevision) return;
          tile.width=160; tile.height=90;
          const fit=Math.max(tile.width/gif.width,tile.height/gif.height);
          const width=gif.width*fit,height=gif.height*fit;
          tile.getContext('2d').drawImage(image,(tile.width-width)/2,(tile.height-height)/2,width,height);
          tile.dataset.frame=index;
        } catch {
          // A missing thumbnail must not prevent setting the trim range.
        } finally {image?.close();}
      }
    }
    stripObserver = new ResizeObserver(fillStrip);
    stripObserver.observe(ruler);
    ruler.addEventListener('click',(event)=>{
      if (saving || event.target.closest('button')) return;
      const {left,width}=ruler.getBoundingClientRect();
      if (!width) return;
      stop();
      paint(Math.max(first,Math.min(last,Math.floor((event.clientX-left)*total/width))));
    });
    async function paint(index) {
      const version = ++drawRevision;
      let image;
      try {
        ({image} = await decoder.decode({frameIndex:index}));
        if (!dialog.open || version!==drawRevision) return false;
        context.clearRect(0,0,frame.width,frame.height);
        context.drawImage(image,0,0,frame.width,frame.height);
        frame.dataset.frame = index;
        ruler.style.setProperty('--cursor',100*(index+.5)/total+'%');
        return true;
      } catch {
        if (dialog.open && version===drawRevision) info.textContent = tr('Не удалось показать этот кадр.');
        return false;
      } finally { image?.close(); }
    }

    function update() {
      ruler.style.setProperty('--start',100*first/total+'%');
      ruler.style.setProperty('--end',100*(last+1)/total+'%');
      const startTime=fmt(offsets[first]), endTime=fmt(offsets[last+1]);
      from.textContent=tr('Начало %1',startTime); to.textContent=tr('Конец %1',endTime);
      start.setAttribute('aria-valuemin',0);
      start.setAttribute('aria-valuemax',last);
      start.setAttribute('aria-valuenow',first);
      start.setAttribute('aria-valuetext',tr('%1, кадр %2',startTime,first+1));
      end.setAttribute('aria-valuemin',first+1);
      end.setAttribute('aria-valuemax',total);
      end.setAttribute('aria-valuenow',last+1);
      end.setAttribute('aria-valuetext',tr('%1, кадр %2',endTime,last+1));
      info.textContent = tr('Останется %1 · Кадры с %2 по %3 из %4',fmt(offsets[last+1]-offsets[first]),first+1,last+1,total);
      apply.disabled = first===0 && last===total-1;
    }
    function change(kind, value) {
      stop();
      const previous = kind==='start' ? first : last;
      if (kind==='start') first=Math.min(last,Math.max(0,value));
      else last=Math.max(first,Math.min(total-1,value-1));
      const edge=kind==='start' ? first : last;
      if (edge!==previous || frame.dataset.frame!==String(edge)) {
        update();
        paint(edge);
      }
    }
    play = button(tr('Предпросмотр'),()=>{
      if (play.textContent===tr('Пауза')) { stop(); return; }
      stop();
      const version = playRevision;
      play.textContent = tr('Пауза');
      async function next(index) {
        if (version!==playRevision || !dialog.open) return;
        if (!await paint(index) || version!==playRevision) return;
        timer = setTimeout(()=>next(index<last ? index+1 : first),gif.frames[index].previewDelay);
      }
      next(first);
    });
    const apply = button(tr('Применить обрезку'),async ()=>{
      if (saving || (first===0 && last===gif.frames.length-1)) return;
      stop(); ++drawRevision;
      saving=true; setBusy(true);
      for (const el of [start,end,play,close,apply]) el.disabled=true;
      info.textContent=tr('Сохраняю фрагмент…');
      try {
        let output = GIFTrimCore.losslessGif(gif,first,last);
        if (!output) {
          const canvas = create('canvas');
          canvas.width=gif.width; canvas.height=gif.height;
          const ctx = canvas.getContext('2d',{willReadFrequently:true});
          const target = gifenc.GIFEncoder();
          const transparent = gif.frames.some((f)=>f.transparent);
          for (let i=first;i<=last;i++) {
            info.textContent=tr('Собираю кадр %1 из %2…',i-first+1,last-first+1);
            await new Promise((resolve)=>setTimeout(resolve,0));
            const {image}=await decoder.decode({frameIndex:i});
            try {
              ctx.clearRect(0,0,canvas.width,canvas.height);
              ctx.drawImage(image,0,0);
              const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
              const {index,palette}=GIFTrimCore.indexedPixels(pixels,transparent,gifenc);
              target.writeFrame(index,canvas.width,canvas.height,{
                palette,delay:gif.frames[i].delay,repeat:gif.repeat,transparent,transparentIndex:0,dispose:2
              });
              if (target.bytesView().length > maxMedia) throw Error(tr('Фрагмент больше %1 МиБ. Выбери более короткий отрезок.',maxMediaMiB));
            } finally { image.close(); }
          }
          target.finish();
          output = new Blob([target.bytesView()],{type:'image/gif'});
        }
        if (output.size > maxMedia) throw Error(tr('Фрагмент больше %1 МиБ. Выбери более короткий отрезок.',maxMediaMiB));
        const key = crypto.randomUUID()+'.gif';
        await localPut('media',key,output);
        localMediaUrls.set(key,URL.createObjectURL(output));
        step.media = {...source,key,caption:step.caption};
        const stepIndex = draft.steps.indexOf(step);
        dialog.close(); setBusy(false); render();
        main.querySelectorAll('.step-editor')[stepIndex]?.querySelector('.gif-trim-trigger')?.focus({preventScroll:true});
        status(tr('Обрезка применена. Сохрани урок, чтобы оставить этот фрагмент.'));
      } catch(error) {
        saving=false; setBusy(false);
        for (const el of [start,end,play,close,apply]) el.disabled=false;
        info.textContent=error.message || tr('Не удалось сохранить GIF.');
      }
    },'button primary');
    actionsRow.prepend(play,apply);
    update(); paint(first); fillStrip();
  } catch(error) {
    if (dialog.open) info.textContent=error.message || tr('Не удалось открыть GIF.');
  }
}
