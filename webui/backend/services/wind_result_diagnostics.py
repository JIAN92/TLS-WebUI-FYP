"""Task-bound wind diagnostics. Full selected records; PSD is one-sided per Hz."""
from pathlib import Path
from functools import lru_cache
import csv
import json
import math
import numpy as np
from scipy import signal
from scipy.stats import chi2
from ..utils.long_paths import io_path
from ..portable import wind


def load_json(path, default=None):
    if path is None or not io_path(path).is_file():
        return {} if default is None else default
    return json.loads(io_path(path).read_text(encoding='utf-8-sig'))


def number(value, default=0.):
    try:
        value=float(value)
        return value if math.isfinite(value) else default
    except (TypeError, ValueError):
        return default


def _inside(base, value):
    path=Path(value)
    path=(path if path.is_absolute() else base/path).resolve()
    if not path.is_relative_to(base):
        raise ValueError('Wind diagnostic path is outside the selected project')
    return path


def _task_files(base, task):
    result=[]
    for entry in task.get('artifacts',{}).get('files',[]):
        path=_inside(base,entry['path'])
        result.append((path,entry))
    return result


def select_task(base, manifest, task_id='', selected_path=''):
    tasks=[t for t in manifest.get('tasks',[]) if t.get('task_type') in ('load_wind_velocity','load_wind') and t.get('status')=='success' and t.get('output',{}).get('generation_stage')!='force']
    if task_id:
        tasks=[t for t in tasks if t.get('task_id')==task_id]
    if selected_path:
        selected=_inside(base,selected_path)
        tasks=[t for t in tasks if any(p==selected for p,_ in _task_files(base,t))]
    if not tasks:
        raise ValueError('No successful wind task matches the selected result; generate wind data first')
    task=max(tasks,key=lambda t:(t.get('end_time',''),t.get('task_id','')))
    files=_task_files(base,task)
    histories=[(p,e) for p,e in files if p.name.startswith('wind_u_timeseries_') and p.suffix=='.txt']
    output=task.get('output',{})
    primary=(output.get('wind_files') or output.get('summary',{}).get('files') or {}).get('u_txt')
    if primary:
        primary=_inside(base,primary)
        histories=[(p,e) for p,e in histories if p==primary]
    if len(histories)!=1:
        raise ValueError('Selected wind task does not contain one unambiguous velocity history')
    u_file=histories[0][0]
    if selected_path and _inside(base,selected_path).parent!=u_file.parent:
        raise ValueError('Selected file is a dependency snapshot, not the generated wind result of this task')
    # Check every file used below against this task, never another task's latest files.
    for path,entry in files:
        if path.parent!=u_file.parent:
            continue
        if not io_path(path).is_file():
            raise ValueError('Wind result file is missing: '+path.name)
        st=io_path(path).stat()
        if st.st_size!=int(entry.get('size',-1)) or st.st_mtime_ns!=int(entry.get('mtime_ns',-1)):
            raise ValueError('Wind result file was modified after generation: '+path.name)
    return task,u_file,[p for p,_ in files]


def find_file(files, predicate, directory=None):
    found=[p for p in files if (directory is None or p.parent==directory) and predicate(p.name)]
    if len(found)>1:
        raise ValueError('Ambiguous wind diagnostic companion files')
    return found[0] if found else None


def read_points(path):
    from ..portable.force_point_io import read_points as reader
    result=[]
    for row in reader(io_path(path),include_fragments=False):
        clean={}
        for key,value in row.items():
            text=str(value or '').strip()
            try:clean[key]=float(text)
            except ValueError:clean[key]=text
        clean.setdefault('U_mean',clean.get('MeanU',0.))
        clean.setdefault('Iu',clean.get('Iu_target',0.))
        result.append(clean)
    return result


def read_columns(path, point_count, indices, dt, start=None, end=None):
    """Stream all rows, retain only requested columns/time window; never truncate."""
    times=[];values=[[] for _ in indices];previous=None;first=None;total=0;observed_dt=None
    has_time=None
    with io_path(path).open(encoding='utf-8-sig') as stream:
        for line in stream:
            text=line.strip()
            if not text:continue
            parts=text.split(',') if ',' in text else text.split()
            try:head=float(parts[0])
            except ValueError:
                if total:raise ValueError('Unexpected nonnumeric row in wind history')
                continue
            if has_time is None:has_time=len(parts)==point_count+1
            expected=point_count+(1 if has_time else 0)
            if len(parts)!=expected:raise ValueError('Wind history column count differs from its point snapshot')
            t=head if has_time else total*dt
            if not math.isfinite(t):raise ValueError('Nonfinite wind history time')
            if first is None:first=t
            if previous is not None:
                increment=t-previous
                if observed_dt is None:observed_dt=increment
                if increment<=0 or not math.isclose(increment,observed_dt,rel_tol=1e-6,abs_tol=1e-9):
                    raise ValueError('Wind history has missing or nonuniform time samples')
            previous=t;total+=1
            if start is not None and t<start-1e-8:continue
            if end is not None and t>end+1e-8:continue
            row=[float(parts[i if has_time else i-1]) for i in indices]
            if not all(math.isfinite(v) for v in row):raise ValueError('Nonfinite wind velocity sample')
            times.append(t)
            for column,value in zip(values,row):column.append(value)
    observed_dt=observed_dt or dt
    if not math.isclose(observed_dt,dt,rel_tol=1e-6,abs_tol=1e-9):
        raise ValueError('History time step differs from the saved task metadata')
    return np.asarray(times),np.asarray(values),dict(total_samples=total,first_time=first,last_time=previous,dt=observed_dt,has_time=has_time)


def _pow2(n):return 2**int(math.floor(math.log2(max(16,n))))


def segment_length(n, requested=None, required=None):
    if requested not in (None,'','0',0):
        length=int(requested)
        if not 16<=length<=n:raise ValueError('Segment length must be between 16 and the selected sample count')
        return length
    maximum=min(8192,_pow2(max(16,2*n//9)))
    proposed=min(2048,_pow2(max(16,n//4)))
    if required:proposed=2**int(math.ceil(math.log2(max(16,required))))
    return max(16,min(maximum,proposed,n))


def average_metadata(n,length,dt):
    hop=length//2;count=1+(n-length)//hop
    win=signal.windows.hann(length,sym=False)
    denominator=1.
    for j in range(1,min(count,(length-1)//hop+1)):
        shift=j*hop
        correlation=float(np.dot(win[:-shift],win[shift:])/np.dot(win,win))
        denominator+=2*(1-j/count)*correlation**2
    effective=count/denominator
    null95=(math.sqrt(1-.05**(1/(effective-1))) if effective>1 else None)
    dof=2*effective
    return dict(window='Hann (periodic)',segment_length=length,segment_seconds=length*dt,
                overlap=length-hop,segment_count=count,effective_average_count=effective,
                resolution_hz=1/(length*dt),equivalent_noise_bandwidth_hz=float(np.sum(win*win)/(np.sum(win)**2)/dt),
                null_coherence_95_amplitude=null95,psd_95_factor_lower=float(dof/chi2.ppf(.975,dof)),psd_95_factor_upper=float(dof/chi2.ppf(.025,dof)),
                confidence_method='approximate independent-average correction for window overlap')


def expected_welch(frequencies,spectral_density,df,length,dt):
    """Expected same-window, segment-demeaned density from the finite SRM band.

    This deterministic covariance calculation never reads the realized spectrum.
    It accounts for spectral leakage and segment mean removal without fitting.
    """
    lags=np.arange(length)*dt;covariance=np.zeros(length)
    for start in range(0,len(frequencies),256):
        f=frequencies[start:start+256]
        covariance+=np.cos(2*np.pi*f[:,None]*lags) .T @ (spectral_density[start:start+256]*df)
    win=signal.windows.hann(length,sym=False)
    ac=signal.correlate(win,win,mode='full',method='fft')[length-1:]
    folded=np.zeros(length);folded[0]=covariance[0]*ac[0]
    offsets=np.arange(1,length)
    np.add.at(folded,offsets,covariance[1:]*ac[1:])
    np.add.at(folded,(-offsets)%length,covariance[1:]*ac[1:])
    partial=np.cumsum(covariance)
    covariance_with_mean=(partial+partial[::-1]-covariance[0])/length
    mean_variance=float(np.mean(covariance_with_mean))
    wfft=np.fft.rfft(win)
    power=np.fft.rfft(folded).real-2*np.real(np.fft.rfft(win*covariance_with_mean)*np.conj(wfft))+mean_variance*np.abs(wfft)**2
    power*=dt/np.dot(win,win)
    power[1:]*=2
    if length%2==0:power[-1]*=.5
    return np.maximum(power,0.)


def estimate(a,b,dt,options=None,decay=0.):
    options=options or {};n=len(a);fs=1/dt
    if n<32:raise ValueError('At least 32 samples are required in the selected analysis interval')
    pl=segment_length(n,options.get('psd_segment'))
    cl=segment_length(n,options.get('coherence_segment'),4*fs*decay/math.log(2) if decay>0 else None)
    method=options.get('psd_method','welch')
    if method not in ('welch','periodogram'):raise ValueError('Unsupported PSD estimator')
    if method=='periodogram':
        pf,pp=signal.periodogram(a,fs=fs,window='boxcar',detrend='constant',scaling='density')
        pm=dict(method='periodogram',segment_length=n,segment_seconds=n*dt,segment_count=1,resolution_hz=fs/n)
    else:
        pf,pp=signal.welch(a,fs=fs,window='hann',nperseg=pl,noverlap=pl//2,detrend='constant',scaling='density')
        pm=dict(method='welch',**average_metadata(n,pl,dt))
    cm=average_metadata(n,cl,dt)
    if b is None or cm['segment_count']<2 or np.var(a)<1e-24 or np.var(b)<1e-24:
        cf=np.asarray([]);coh=np.asarray([])
    else:
        cf,c2=signal.coherence(a,b,fs=fs,window='hann',nperseg=cl,noverlap=cl//2,detrend='constant')
        coh=np.sqrt(np.clip(c2,0,1))
    # Parseval check uses the same demeaned complete record, not a Welch integral.
    ef,ep=signal.periodogram(a,fs=fs,window='boxcar',detrend='constant',scaling='density')
    variance=float(np.var(a));energy=float(np.sum(ep)*(ef[1]-ef[0]))
    return pf,pp,cf,coh,pm,cm,dict(time_variance=variance,periodogram_variance=energy,parseval_relative_error=abs(energy-variance)/max(variance,1e-30))


def target_spectrum(frequencies,point,detail,case,window=None,point_index=0):
    z=np.asarray([max(number(point.get('z_rel',point.get('Z'))),1e-6)])
    mean=np.asarray([max(number(point.get('U_mean')),0.)])
    iu=np.asarray([max(number(point.get('Iu')),0.)])
    if window:
        mean=np.asarray([window['point_mean_u'][point_index]])
        iu=np.asarray([number(window['Iu'])*window['point_ki'][point_index]])
    if case in ('typhoon','multistage_typhoon'):
        return wind._wang_spectrum(frequencies,z,mean,iu*mean,str(detail.get('typhoon_stage','TES')).upper(),1e-6)[:,0]
    if case in ('typhoon_full_process','holland_track_typhoon'):
        if not window:raise ValueError('Local typhoon target metadata is unavailable')
        return wind._qin_spectrum(frequencies,z,mean,iu*mean,window['region'],detail,{})[:,0]
    lu=np.asarray([max(number(point.get('Lu')),1e-6)])
    zref=number(detail.get('z_ref'),10);z0=number(detail.get('z0'),.05)
    ustar=number(detail.get('u_ref'),18)*number(detail.get('kappa'),.4)/math.log(zref/z0)
    return wind._wind_spectrum(frequencies,z,mean,lu,iu,ustar,detail,{})[:,0]


def coherence_decay(a,b,detail,coherence,edition,window=None,ai=0,bi=0):
    theta=math.radians(number(window.get('wind_dir_deg')) if window else number(coherence.get('theta_deg'),number(detail.get('theta_deg'))))
    dx=number(a.get('X'))-number(b.get('X'));dy=number(a.get('Y'))-number(b.get('Y'))
    dz=number(a.get('z_rel',a.get('Z')))-number(b.get('z_rel',b.get('Z')))
    longitudinal=dx*math.cos(theta)+dy*math.sin(theta);lateral=-dx*math.sin(theta)+dy*math.cos(theta)
    kind=str(coherence.get('distance_metric_type',''))
    ctype=str(coherence.get('type',detail.get('coherence_type',''))).lower()
    if kind in ('wang_stage_cy_cz','qin_holland_cy_cz'):
        metric=math.hypot(number(coherence.get('cy'),7)*lateral,number(coherence.get('cz'),10)*dz)
    elif kind=='physical_3d' or ctype=='davenport_physical_3d':
        metric=math.sqrt(dx*dx+dy*dy+(number(a.get('Z'))-number(b.get('Z')))**2)
    elif kind=='davenport_3d_weighted_wind_axes' or ctype=='davenport_weighted_wind_axes':
        if not detail.get('use_zrel',True):dz=number(a.get('Z'))-number(b.get('Z'))
        metric=math.sqrt((number(coherence.get('c_x'),number(detail.get('coh_cx'),16))*lateral)**2+(number(coherence.get('c_y'),number(detail.get('coh_cy'),8))*longitudinal)**2+(number(coherence.get('c_z'),number(detail.get('coh_cz'),10))*dz)**2)
    elif kind=='wind_axis_anisotropic' or ctype=='anisotropic_length_scale':
        metric=math.sqrt((longitudinal/number(detail.get('lambda_x'),1))**2+(lateral/number(detail.get('lambda_y'),1))**2+(dz/number(detail.get('lambda_z'),1))**2)
    else:raise ValueError('Saved coherence distance definition is unavailable')
    fixed=coherence.get('coherence_speed_basis')=='fixed_reference_speed'
    speed=number(coherence.get('coherence_reference_speed_mps'),number(detail.get('u_ref'),18)) if fixed else .5*(number(a.get('U_mean'))+number(b.get('U_mean')))
    if window:speed=.5*(window['point_mean_u'][ai]+window['point_mean_u'][bi])
    alpha=number(coherence.get('alpha',coherence.get('C')),1)
    return alpha*metric/max(speed,1e-6),dict(distance_metric=metric,speed_mps=speed,speed_basis='fixed_reference_speed' if fixed else 'pairwise_local_mean',theta_deg=math.degrees(theta))


def diagnose(base,manifest,point_index=1,task_id='',selected_path='',options=None,edition='V4'):
    base=Path(base).resolve();options=options or {}
    task,u_file,files=select_task(base,manifest,task_id,selected_path)
    directory=u_file.parent
    points_file=find_file(files,lambda n:n.startswith('wind_points_') and n.endswith('.csv'),directory)
    if not points_file:raise ValueError('Selected task has no wind point summary')
    points=read_points(points_file)
    if not 1<=int(point_index)<=len(points):raise ValueError('Selected wind point is outside this result')
    point_index=int(point_index);pi=point_index-1
    requested=options.get('pair')
    pair=int(requested) if requested not in (None,'') else (point_index+1 if point_index<len(points) else max(1,point_index-1))
    if not 1<=pair<=len(points) or (len(points)>1 and pair==point_index):raise ValueError('Select two distinct wind points')
    pj=pair-1
    validation=load_json(find_file(files,lambda n:n=='wind_validation_summary.json',directory))
    coherence=load_json(find_file(files,lambda n:n=='coherence_model_summary.json',directory))
    context=load_json(find_file(files,lambda n:n=='wind_diagnostic_context.json',directory))
    normalized=load_json(base/'runs'/task['task_id']/'normalized_config.json')
    config=normalized.get('payload') or task.get('input',{})
    detail=context.get('wind_detail') or config.get('wind_detail',config)
    case=str(detail.get('wind_case_type',config.get('wind_case_type','normal_strong_wind')))
    dt=number(validation.get('dt'),number(detail.get('dt'),.05));warnings=[]
    if not coherence.get('coherence_speed_basis'):
        metadata=load_json(find_file(files,lambda n:n.startswith('wind_model_metadata_') and n.endswith('.json'),directory))
        if 'fixed reference speed' in str(metadata.get('algorithm','')):
            coherence=dict(coherence,coherence_speed_basis='fixed_reference_speed',coherence_reference_speed_mps=detail.get('u_ref',18))
    start=number(options['start']) if options.get('start') not in (None,'') else None
    end=number(options['end']) if options.get('end') not in (None,'') else None
    if start is not None and end is not None and end<=start:raise ValueError('Analysis end must exceed its start')
    window=None;model_valid=True
    holland=case in ('typhoon_full_process','holland_track_typhoon')
    windows=context.get('windows',[])
    if holland:
        if not windows:
            model_valid=False;warnings.append('typhoon_metadata_missing')
        else:
            ramp=number(detail.get('holland_ramp_sec'),60)
            if start is None and end is None:
                window=min(windows,key=lambda w:abs(number(w['center_s'])-number(validation.get('duration'))/2))
                start=number(window['start_s'])+(ramp if window['start_s']>0 else 0)
                end=number(window['end_s'])-(ramp if window['end_s']<number(validation.get('duration')) else 0)
            for candidate in windows:
                low=candidate['start_s']+(ramp if candidate['start_s']>0 else 0)
                high=candidate['end_s']-(ramp if candidate['end_s']<number(validation.get('duration')) else 0)
                if start is not None and end is not None and low-1e-8<=start<end<=high+1e-8:window=candidate;break
            else:model_valid=False;warnings.append('nonstationary_interval')
    time,columns,record=read_columns(u_file,len(points),[point_index,pair],dt,start,end)
    if len(time)<32:raise ValueError('At least 32 samples are required in the selected analysis interval')
    if validation.get('n_steps') and record['total_samples']!=int(validation['n_steps']):raise ValueError('Wind history sample count differs from its saved snapshot')
    means=np.full_like(columns,0.)
    total=validation.get('u_timeseries_quantity')=='total_along_wind' or case in ('typhoon','multistage_typhoon','typhoon_full_process','holland_track_typhoon')
    if holland:
        mean_file=find_file(files,lambda n:n.startswith('wind_mean_u_timeseries_'),directory)
        if mean_file:
            mt,means,_=read_columns(mean_file,len(points),[point_index,pair],dt,start,end)
            if not np.array_equal(mt,time):raise ValueError('Typhoon mean history is not aligned with its velocity record')
        else:
            model_valid=False
            if 'typhoon_metadata_missing' not in warnings:warnings.append('typhoon_metadata_missing')
            means[:]=np.mean(columns,axis=1)[:,None]
    elif total:means[:]=np.asarray([number(points[pi].get('U_mean')),number(points[pj].get('U_mean'))])[:,None]
    else:means[:]=np.asarray([number(points[pi].get('U_mean')),number(points[pj].get('U_mean'))])[:,None]
    fluctuation=columns-means if total else columns
    total_velocity=columns if total else columns+means
    decay,pair_meta=coherence_decay(points[pi],points[pj],detail,coherence,edition,window,pi,pj)
    pf,psd,cf,coh,pm,cm,metrics=estimate(fluctuation[0],fluctuation[1] if pi!=pj else None,dt,options,decay)
    grid=dict(validation.get('frequency_grid',{}))
    if holland and window and model_valid:
        grid.update(first_frequency_hz=window['df'],frequency_spacing_hz=window['df'],frequency_count=window['nfreq'],
                    last_frequency_hz=window['actual_fmax'],actual_fmax_hz=window['actual_fmax'])
    fmin=number(grid.get('first_frequency_hz'),1/(record['total_samples']*dt))
    fmax=number(grid.get('actual_fmax_hz',grid.get('last_frequency_hz')),number(detail.get('fmax'),.5/dt))
    output_nyquist=.5/dt
    if fmax>output_nyquist*(1+1e-8):model_valid=False;warnings.append('aliased_output')
    limit=min(fmax,output_nyquist)
    if any(number(points[j].get('U_mean'))<=1e-8 for j in (pi,pj)) or metrics['time_variance']<1e-24:
        model_valid=False;warnings.append('zero_mean')
    fp=pf[(pf>0)&(pf<=limit)]
    target=target_spectrum(fp,points[pi],detail,case,window,pi) if model_valid else np.asarray([])
    display_min=number(options.get('psd_min'),pm['resolution_hz'])
    display_max=number(options.get('psd_max'),limit)
    display_max=min(display_max,limit)
    if display_min<0 or display_max<=display_min:raise ValueError('PSD frequency limits are invalid')
    cp=cf[(cf>0)&(cf<=limit)];theory_coh=np.exp(-cp*decay)
    f50=math.log(2)/decay if decay>0 else None;f05=math.log(20)/decay if decay>0 else None
    desired=min(limit,max(2*cm['resolution_hz'],1.25*f05)) if f05 else min(limit,1.)
    magnitude=10**math.floor(math.log10(max(desired,1e-12)))
    auto_max=min(limit,math.ceil(desired/magnitude)*magnitude)
    coh_max=min(limit,number(options.get('coherence_max'),auto_max))
    if coh_max<=0:raise ValueError('Coherence frequency limit must be positive')
    adequate=pi!=pj and (f50 is None or cm['resolution_hz']<=f50/4) and cm['effective_average_count']>=4
    if not adequate:warnings.append('coherence_resolution_insufficient')
    if cm['segment_count']<2:warnings.append('coherence_averages_insufficient')
    if pm['segment_count']<4 and pm['method']=='welch':warnings.append('psd_averages_insufficient')
    if model_valid:
        df=number(grid.get('frequency_spacing_hz'),fmin)
        count=int(grid.get('frequency_count') or math.floor(limit/df))
        sf=np.arange(1,count+1)*df;sf=sf[sf<=limit+1e-10]
        ss=target_spectrum(sf,points[pi],detail,case,window,pi)
        active=(fp>=max(fmin,pm['resolution_hz']))&(fp<=max(limit-pm['resolution_hz'],0))
        values=psd[(pf>0)&(pf<=limit)]
        reference=target
        if pm['method']=='welch':
            ew=expected_welch(sf,ss,df,pm['segment_length'],dt)
            reference=ew[(pf>0)&(pf<=limit)]
            metrics['psd_error_reference']='finite-band same-window expectation including segment mean removal'
        else:metrics['psd_error_reference']='raw finite-band model; single-record periodogram has high variability'
        bands=[]
        for lo,hi in [(0,.1),(.1,1),(1,limit)]:
            mask=active&(fp>=lo)&(fp<hi)
            if np.count_nonzero(mask)>=2:
                bands.append(dict(lower_hz=lo,upper_hz=hi,median_psd_ratio=float(np.median(values[mask]/np.maximum(reference[mask],1e-30))),median_absolute_log_error=float(np.median(np.abs(np.log(np.maximum(values[mask],1e-30)/np.maximum(reference[mask],1e-30)))))))
        metrics['psd_bands']=bands
        variance_target=float(np.sum(ss)*df)
        metrics.update(target_band_variance=variance_target,variance_ratio=metrics['time_variance']/max(variance_target,1e-30))
        mask=(cp>=cm['resolution_hz'])&(theory_coh>=.05)
        cv=coh[(cf>0)&(cf<=limit)]
        metrics['coherence_main_band_rmse']=float(np.sqrt(np.mean((cv[mask]-theory_coh[mask])**2))) if adequate and np.any(mask) else None
        tail=(cp>=cm['resolution_hz'])&(theory_coh<.05)
        metrics['coherence_low_target_mean']=float(np.mean(cv[tail])) if np.any(tail) else None
    # Display reduction only: all samples have already participated in estimation.
    stride=max(1,int(math.ceil(len(time)/4000)));indices=np.unique(np.r_[np.arange(0,len(time),stride),len(time)-1])
    p_mask=(pf>=max(display_min,1e-12))&(pf<=display_max)
    target_mask=(fp>=max(display_min,1e-12))&(fp<=display_max)
    c_mask=(cf>0)&(cf<=coh_max);ct_mask=cp<=coh_max
    p_indices=np.flatnonzero(p_mask);target_indices=np.flatnonzero(target_mask)
    if len(p_indices)>3500:
        keep=np.unique(np.rint(np.geomspace(1,len(p_indices),3500)).astype(int)-1)
        p_indices=p_indices[keep];target_indices=target_indices[keep]
    return dict(schema_version=3,task_id=task['task_id'],task_completed_at=task.get('end_time',''),case=case,
        points=[dict(id=i+1,label=f"P{i+1} {p.get('type_name','')} z={number(p.get('Z')):.3f} m") for i,p in enumerate(points)],
        point_index=point_index,pair_index=pair,point=points[pi],pair_point=points[pj],pair=pair_meta,
        dt=dt,fs=1/dt,sample_count=len(time),source_sample_count=record['total_samples'],
        start=float(time[0]),end=float(time[-1]),source_start=record['first_time'],source_end=record['last_time'],
        time=time[indices].tolist(),u=fluctuation[0,indices].tolist(),total_u=total_velocity[0,indices].tolist(),plot_stride=stride,
        spectrum=dict(frequencies=pf[p_indices].tolist(),estimated=psd[p_indices].tolist(),target_frequencies=fp[target_indices].tolist(),target=target[target_indices].tolist() if target.size else [],metadata=pm,display_min=display_min,display_max=display_max),
        coherence=dict(frequencies=cf[c_mask].tolist(),estimated=coh[c_mask].tolist(),target_frequencies=cp[ct_mask].tolist(),target=theory_coh[ct_mask].tolist() if model_valid else [],metadata=cm,display_max=coh_max,f50=f50,f05=f05,adequate=adequate),
        synthesis_grid=grid,metrics=metrics,warnings=list(dict.fromkeys(warnings)),valid_for_quantitative_comparison=model_valid,
        files=dict(u=u_file.relative_to(base).as_posix(),points=points_file.relative_to(base).as_posix()),
        load_config=config,validation=validation)


def generation_summary(fluctuations,dt,state):
    """Initial result metadata uses the same estimators as subsequent diagnostics."""
    if len(fluctuations)<32 or fluctuations.shape[1]<1:return {}
    if state.get('holland'):
        return dict(status='local_window_required',reason='Nonstationary histories must be evaluated against saved local window targets')
    decay=float(state['alpha']*state['distance_metric'][0,1]/state['ubar'][0,1]) if fluctuations.shape[1]>1 else 0.
    pf,pp,cf,cc,pm,cm,metrics=estimate(fluctuations[:,0],fluctuations[:,1] if fluctuations.shape[1]>1 else None,dt,decay=decay)
    freq=np.asarray(state['frequencies']);s=np.asarray(state['spectra'])[:,0]
    mask=(pf>=freq[0])&(pf<=freq[-1]);target=np.interp(pf[mask],freq,s)
    df=float(freq[1]-freq[0]) if len(freq)>1 else float(freq[0])
    metrics.update(target_band_variance=float(np.sum(s)*df),variance_ratio=metrics['time_variance']/max(float(np.sum(s)*df),1e-30))
    cmask=(cf>0)&(cf<=freq[-1]);theory=np.exp(-cf[cmask]*decay)
    main=(cf[cmask]>=cm['resolution_hz'])&(theory>=.05)
    adequate=decay<=0 or cm['resolution_hz']<=math.log(2)/decay/4
    return dict(schema_version=3,psd_frequency_hz=pf[mask].tolist(),psd_estimated=pp[mask].tolist(),psd_theoretical=target.tolist(),
        coherence_frequency_hz=cf[cmask].tolist(),coherence_simulated=cc[cmask].tolist(),coherence_theoretical=theory.tolist(),
        coherence_main_band_rmse=float(np.sqrt(np.mean((cc[cmask][main]-theory[main])**2))) if adequate and np.any(main) else None,
        psd_metadata=pm,coherence_metadata=cm,metrics=metrics)
