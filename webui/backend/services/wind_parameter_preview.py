"""Lightweight previews using the production core; never synthesize histories."""
from __future__ import annotations
import copy
import json
import math
from functools import lru_cache
from pathlib import Path
import numpy as np
from abaqus_workflow.multitower_case import MultiTowerConfig
from ..portable import wind
from ..portable.case_builder import build_case_dict
from ..portable.terrain_rules import EPS, GROUND_TOL, terrain_from_detail, route_station, zone_indices, checked_zones
from ..services.terrain_preview_service import terrain_elevation
from ..utils.paths import ROOT_DIR
from ..utils.contracts import normalize_wind_detail, time_axis, positive_integer

@lru_cache(maxsize=8)
def _context_cached(serialized):
    data=json.loads(serialized)
    detail=data['detail'];model=data.get('model') or {}
    case_file=data.get('case_json')
    if case_file:
        path=Path(case_file).resolve()
        if not path.is_relative_to(ROOT_DIR) and not data.get('verified_project_case'):raise ValueError('Preview case must belong to this data directory')
        config=MultiTowerConfig.from_json(str(path))
    elif model:
        model=copy.deepcopy(model);md=model.get('model_detail') or model.get('modelDetail') or model
        if detail.get('tower_wind_level_rows'):md['towerWindLevelRows']=detail['tower_wind_level_rows']
        config=MultiTowerConfig.from_dict(build_case_dict('WIND_PREVIEW',model,ROOT_DIR/'webui/data/temp_model_preview'),base_dir=str(ROOT_DIR))
    else:raise ValueError('Define the tower-line model before previewing spatial wind / 请先定义线路与塔线体系')
    mesh,points=wind.build_force_points(config,positive_integer(detail.get('ne_per_group',6)))
    route=[dict(x=p.x,y=p.y,z=p.z,kind=p.kind,name=p.name) for p in config.chain_points]
    return config,points,route

def context(payload):
    detail=copy.deepcopy(payload.get('wind_detail') or {})
    from ..portable.terrain_catalog import validate_direction
    validate_direction(detail,payload)
    detail=normalize_wind_detail(detail,edition=payload.get('edition','V3'))
    data=dict(model=payload.get('model'),case_json=payload.get('case_json'),detail={k:detail[k] for k in ('ne_per_group','tower_wind_level_rows') if k in detail})
    project_id=payload.get('project_id')
    if project_id and not data.get('case_json'):
        from .project_service import get_project
        saved=get_project(str(project_id))
        override=payload.get('case_override')
        if isinstance(override,dict) and detail.get('tower_wind_level_rows'):
            data['model']=override
        else:
            case=saved.get('case_json')
            if case:
                case=Path(case);case=case if case.is_absolute() else ROOT_DIR/case
                if case.is_file():data.update(case_json=str(case),model=None,verified_project_case=True)
    if data.get('case_json'):
        p=Path(data['case_json']);data['case_mtime']=p.stat().st_mtime_ns
    config,points,route=_context_cached(json.dumps(data,sort_keys=True))
    points=copy.deepcopy(points)
    terrain=terrain_from_detail(detail)
    points=wind.refine_terrain_wire_groups(points,terrain,route)
    x=np.asarray([p['X'] for p in points]);y=np.asarray([p['Y'] for p in points]);z=np.asarray([p['Z'] for p in points])
    ground=terrain_elevation(x,y,terrain,route)[0];raw=z-ground
    indices=zone_indices(x,y,route,checked_zones(terrain.get('zones')) if terrain.get('enabled') else [])
    for i,p in enumerate(points):
        p.update(h_terrain=float(ground[i]),z_rel=float(max(raw[i],0)),clearance=float(raw[i]),_route_points=route,
            terrain_zone=terrain['zones'][indices[i]]['name'] if indices[i]>=0 else 'default',ground_boundary=bool(abs(raw[i])<=GROUND_TOL))
    detail.update(_terrain_reference_points=points,_route_points=route)
    warnings=[]
    if np.any(raw < -GROUND_TOL):warnings.append('负离地高度：当前模型与地形相交，正式生成将报错 / Negative clearance: generation is blocked')
    try:wind.validate_wire_clearance(points,terrain,route)
    except ValueError as error:
        if not warnings:warnings.append(str(error))
    return config,points,route,terrain,detail,warnings

def point_table(points,mu,kq,ki,route):
    stations=route_station([p['X'] for p in points],[p['Y'] for p in points],route)
    return [dict(point_id=p['PointID'],type=p['type_name'],part=p.get('part_name',''),x=p['X'],y=p['Y'],z=p['Z'],
                 station=float(stations[i]),ground=p['h_terrain'],clearance=p['clearance'],zone=p['terrain_zone'],
                 mu=float(mu[i]),kq=float(kq[i]),ki=float(ki[i]),valid=p['clearance']>=-GROUND_TOL)
            for i,p in enumerate(points)]

def _geometry_parameters(points,detail,theta):
    from ..portable.terrain_matching import bypass,mode,factors
    if bypass(detail):
        return dict(H=0.,Lu=0.,Ld=0.,slope=0.,crest=[0,0],origin=[0,0],Lx=0.,Ly=0.,theta_deg=theta,influence_up=0.,influence_down=0.,factor_active=False,match_info={'method':'typhoon_disabled','kind':'ground_only','code':'none','version':1})
    if mode(detail) in {'auto','manual'}:
        terrain=terrain_from_detail(detail)
        # Resolve the reference section at its crest, independent of model points.
        origin=wind._vector2(detail,{},'terrain_origin',(0,0)) if mode(detail)=='auto' else wind._vector2(detail,{},'terrain_crest',(0,0))
        reference=[dict(X=float(origin[0]),Y=float(origin[1]),Z=10.,z_rel=10.,h_terrain=0.)]
        mu,kq,ki,resolved=factors(reference,np.array([float(detail.get('z_ref') or 10)]),theta,detail)
        H=float(resolved.get('H',0));lu=float(resolved.get('Lu',0));ld=float(resolved.get('Ld',0));crest=resolved.get('origin',origin.tolist())
        return dict(H=H,Lu=lu,Ld=ld,slope=float(resolved.get('slope',resolved.get('psi',0))),crest=crest,origin=origin.tolist(),Lx=float(terrain['Lx']),Ly=float(terrain['Ly']),theta_deg=theta,
          influence_up=float(resolved.get('influence_up',lu)),influence_down=float(resolved.get('influence_down',ld)),factor_active=bool(detail.get('terrain_enabled')) and str(detail.get('terrain_code_model','none')).lower() not in {'none','off',''},match_info=resolved)
    height,lu,ld,_=wind._terrain_geometry(points,theta,detail,{})
    crest=wind._vector2(detail,{},'terrain_crest',(math.nan,math.nan))
    if not np.isfinite(crest).all():crest=np.asarray([[p['X'],p['Y']] for p in points])[int(np.argmax([p['h_terrain'] for p in points]))]
    terrain=terrain_from_detail(detail)
    model=str(detail.get('terrain_code_model','none')).lower();up,down=lu,ld
    if model in ('asce7','asce_7'):
        _,_,mu_up,mu_down=wind._asce_defaults(str(detail.get('terrain_type','peak')),str(detail.get('asce_exposure','C')))
        length=2*height if height/lu>.5 else lu
        up=(wind._optional_float(detail,{},'asce_mu_upwind') or mu_up)*length
        down=(wind._optional_float(detail,{},'asce_mu_downwind') or mu_down)*length
    return dict(H=height,Lu=lu,Ld=ld,slope=wind._optional_float(detail,{},'terrain_slope') if wind._optional_float(detail,{},'terrain_slope') is not None else height/lu,
                crest=crest.tolist(),origin=wind._vector2(detail,{},'terrain_origin',(0,0)).tolist(),Lx=float(terrain['Lx']),Ly=float(terrain['Ly']),
                theta_deg=theta,influence_up=up,influence_down=down,factor_active=bool(detail.get('terrain_enabled')) and model not in ('none','off','manual','custom_table',''),
                height_rule='actual-clearance; zero-ground boundary; no global minimum',
                auto_fields=[k for k in ('terrain_h','terrain_lu','terrain_ld','terrain_slope','terrain_crest','terrain_lx','terrain_ly') if detail.get(k) in (None,'',[])])

def preview_terrain_factors(payload):
    config,points,route,terrain,detail,warnings=context(payload)
    z=np.asarray([p['z_rel'] for p in points]);theta=float(detail.get('theta_deg',0))
    case=str(detail.get('wind_case_type','normal_strong_wind'))
    if case in ('typhoon_full_process','holland_track_typhoon'):
        total=wind._float(detail,{},'holland_total_hours',12)*3600
        t=float(payload['time_s'] if payload.get('time_s') not in (None,'') else total/2)
        if t<0 or t>total:raise ValueError('Preview time must lie within the typhoon duration')
        state=wind._holland_track_state(_holland_window(detail,t)['center_s'],detail,{},wind._read_holland_track(detail,{}))
        site=np.mean([[p['X'],p['Y']] for p in points],axis=0)
        theta=wind._holland_site_wind(site,state,detail,{})['theta_deg']
    mu,kq,ki=wind._terrain_factors(points,z,theta,detail,{})
    parameters=_geometry_parameters(points,detail,theta)
    correction_profile=None
    if not parameters.get('match_info',{}).get('method')=='typhoon_disabled':
        from ..portable.terrain_matching import mode,section_breakpoints,sample_section,section_segments
        if mode(detail) in {'auto','manual'}:
            extent=max(parameters.get('influence_up',0),parameters.get('influence_down',0),parameters.get('Lu',0),parameters.get('Ld',0),1)*2
            angle=math.radians(theta);crest=np.asarray(parameters['crest']);height=float(detail.get('z_ref') or 10)
            reference=[dict(X=float(crest[0]),Y=float(crest[1]),Z=height)]
            breaks=section_breakpoints(reference,theta,detail,height)
            station=sample_section(np.linspace(-extent,extent,401),breaks,-extent,extent)
            px=crest[0]+station*math.cos(angle);py=crest[1]+station*math.sin(angle)
            ground=terrain_elevation(px,py,terrain,route)[0];height=float(detail.get('z_ref') or 10)
            section=[dict(X=float(x),Y=float(y),Z=float(g)+height,z_rel=height,h_terrain=float(g)) for x,y,g in zip(px,py,ground)]
            smu,skq,ski=wind._terrain_factors(section,np.full(len(section),height),theta,detail,{})
            segments,break_before=section_segments(station,breaks)
            correction_profile=dict(station=station.tolist(),x=px.tolist(),y=py.tolist(),ground=ground.tolist(),mu=smu.tolist(),kq=skq.tolist(),ki=ski.tolist(),height=height,theta_deg=theta,crest=parameters['crest'],segments=segments,break_before=break_before,boundaries=breaks)
    return dict(case=case,points=point_table(points,mu,kq,ki,route),parameters=parameters,correction_profile=correction_profile,
                controls=[dict(name=p['name'],x=p['x'],y=p['y'],z=p['z']) for p in route if p['kind']=='tower'],
                warnings=warnings,valid_for_generation=not warnings,history_generated=False)

def _holland_window(detail,requested_time):
    dt=wind._float(detail,{},'holland_dt',.05)/wind._int(detail,{},'oversample_factor',4)
    total=wind._float(detail,{},'holland_total_hours',12)*3600
    if requested_time<0 or requested_time>total:raise ValueError('Preview time must lie within the typhoon duration')
    window=max(wind._float(detail,{},'holland_window_sec',600),dt)
    ramp=min(max(wind._float(detail,{},'holland_ramp_sec',60),0),.5*window)
    step=max(window-ramp,dt);last=max(0,int(math.floor((total-1e-9)/step)))
    estimate=int(math.floor((requested_time-.5*window)/step))
    indices={0,last,*[max(0,min(last,estimate+i)) for i in range(-2,4)]}
    candidates=[(round(i*step,12),min(round(i*step,12)+window,total)) for i in indices]
    start,end=min(candidates,key=lambda r:abs(.5*(r[0]+r[1])-requested_time))
    first=math.ceil((start-1e-9)/dt);final=math.floor((end+1e-9)/dt)
    period=max((final-first)*dt,dt)
    return dict(start_s=start,end_s=end,center_s=.5*(start+end),period_s=period,requested_time_s=requested_time)

def _frequency_grid(detail,case,payload=None):
    prefix='typhoon_' if case in ('typhoon','multistage_typhoon') else ('holland_' if case in ('typhoon_full_process','holland_track_typhoon') else '')
    dt=float(detail.get(prefix+'dt') or detail.get('dt') or .05)
    oversample=int(detail.get('oversample_factor') or 4)
    if dt<=0 or oversample<2:raise ValueError('Positive dt and oversample_factor >= 2 are required')
    internal_dt=dt/oversample
    if prefix=='holland_':
        total=wind._float(detail,{},'holland_total_hours',12)*3600
        requested=(payload or {}).get('time_s');requested=float(requested) if requested not in (None,'') else total/2
        window=_holland_window(detail,requested);duration=window['period_s']
    elif prefix=='typhoon_':duration=float(detail.get('typhoon_tsim_stage') or 600)
    else:duration=float(detail.get('tsim') or 300)
    # Ordinary SRM uses N*dt; stage/window SRM uses (N-1)*dt.
    times=time_axis(duration,internal_dt)
    period=len(times)*internal_dt if not prefix else float(times[-1])
    df=1/period
    requested=float(detail.get(prefix+'fmax') or (10 if not prefix else 5))
    if requested<=0:raise ValueError('Positive cutoff frequency is required')
    if requested>.5/dt*(1+1e-10):raise ValueError('Wind cutoff exceeds output Nyquist frequency; reduce the cutoff or output time step')
    max_count=int(detail.get(prefix+'max_nfreq') or (4096 if prefix else math.floor(requested/df)))
    count=min(int(math.floor(min(requested,.5/internal_dt)/df+1e-10)),max_count)
    if count<1:raise ValueError('No valid frequencies for the current duration and cutoff')
    indices=np.unique(np.rint(np.geomspace(1,count,min(count,180))).astype(int))
    return indices*df,dict(dt=dt,internal_dt=internal_dt,duration=duration,df=df,requested_fmax=requested,actual_fmax=count*df,
                           frequency_count=count,output_nyquist=.5/dt,internal_nyquist=.5/internal_dt)

def preview_wind_parameters(payload):
    config,points,route,terrain,detail,warnings=context(payload)
    case=str(detail.get('wind_case_type','normal_strong_wind'))
    point_id=int(payload.get('point_id') or 1)
    if not 1<=point_id<=len(points):raise ValueError('Preview point is outside the available load-point range')
    selected=points[point_id-1]
    maximum=float(payload['height_max'] if payload.get('height_max') not in (None,'') else max(60,max(p['z_rel'] for p in points)+10))
    if not math.isfinite(maximum) or maximum<=0:raise ValueError('Positive profile height range is required')
    heights=np.unique(np.r_[np.linspace(0,maximum,121),selected['z_rel'],float(detail.get('z_ref') or 10),float(detail.get('z0') or .05),.01,.1,.5,1.])
    from ..portable.terrain_matching import section_breakpoints,sample_section,section_segments
    height_breaks=section_breakpoints([selected],float(detail.get('theta_deg',0)),detail,vertical=True)
    heights=sample_section(heights,height_breaks,0,maximum)
    profile=[dict(selected,Z=selected['h_terrain']+float(z),z_rel=float(z)) for z in heights]
    actual_z=np.asarray([p['z_rel'] for p in points]);theta=float(detail.get('theta_deg',0))
    frequencies,sampling=_frequency_grid(detail,case,payload)
    track_info=None;stages=[]
    if case in ('normal_strong_wind','normal','ordinary'):
        base=wind._mean_velocity(heights,{**detail,'terrain_enabled':False},{})
        mean=wind._mean_velocity(heights,detail,{},profile)
        actual_mean=wind._mean_velocity(actual_z,detail,{},points)
        iu,lu,u_star=wind._normal_wind_statistics(heights,mean,detail,{})
        actual_iu,actual_lu,_=wind._normal_wind_statistics(actual_z,actual_mean,detail,{})
        ki=np.asarray([p.get('Topo_KI',1) for p in profile]);iu*=ki
        actual_iu*=np.asarray([p.get('Topo_KI',1) for p in points])
        spectra=wind._wind_spectrum(frequencies,heights,mean,lu,iu,u_star,detail,{})
        at=int(np.argmin(abs(heights-selected['z_rel'])))
        components=dict(u=spectra[:,at].tolist())
        sample_mean=float(actual_mean[point_id-1])
    elif case in ('typhoon','multistage_typhoon'):
        base,wm,iu_value,_=wind._stage_mean(profile,heights,theta,{**detail,'terrain_enabled':False},{})
        mean,wm,iu_value,stage_name=wind._stage_mean(profile,heights,theta,detail,{})
        actual_mean,_,_,_=wind._stage_mean(points,actual_z,theta,detail,{})
        actual_iu=np.full(len(points),iu_value)*np.asarray([p.get('Topo_KI',1) for p in points]);actual_lu=np.zeros(len(points))
        at=int(np.argmin(abs(heights-selected['z_rel'])));sigma=mean*np.asarray([p['Topo_KI'] for p in profile])*iu_value
        components={}
        for key,ratio in [('u',1),('v',wind._float(detail,{},'typhoon_iv_ratio',.75)),('w',wind._float(detail,{},'typhoon_iw_ratio',.5))]:
            components[key]=wind._wang_spectrum(frequencies,heights,mean,sigma*ratio,str(detail.get('typhoon_stage') or 'TES'),EPS)[:,at].tolist()
        stages=[dict(stage=name,mean_u=v[0],mean_w=v[1],iu=({'FEWS':.13,'BEWS':.1}.get(name,v[2]) if detail.get('typhoon_iu_source')=='qin_table' else v[2]),selected=name==detail.get('typhoon_stage','TES')) for name,v in wind._WANG_STAGES.items()]
        sample_mean=float(actual_mean[point_id-1])
    elif case in ('typhoon_full_process','holland_track_typhoon'):
        total=float(detail.get('holland_total_hours') or 12)*3600
        t=float(payload.get('time_s') if payload.get('time_s') not in (None,'') else total/2)
        if t<0 or t>total:raise ValueError('Preview time must lie within the typhoon duration')
        track=wind._read_holland_track(detail,{})
        window=_holland_window(detail,t)
        state=wind._holland_track_state(window['center_s'],detail,{},track)
        site=np.mean([[p['X'],p['Y']] for p in points],axis=0)
        base,meta,region,iu_value,*_=wind._holland_mean(profile,heights,site,state,{**detail,'terrain_enabled':False},{})
        mean,meta,region,iu_value,mu,kq,ki=wind._holland_mean(profile,heights,site,state,detail,{})
        theta=meta['theta_deg']
        for i,p in enumerate(profile):p.update(Topo_MU=float(mu[i]),Topo_Kq=float(kq[i]),Topo_KI=float(ki[i]))
        actual_mean,_,_,_,amu,akq,aki=wind._holland_mean(points,actual_z,site,state,detail,{})
        for i,p in enumerate(points):p.update(Topo_MU=float(amu[i]),Topo_Kq=float(akq[i]),Topo_KI=float(aki[i]))
        actual_iu=np.full(len(points),iu_value)*aki;actual_lu=np.zeros(len(points))
        sigma=mean*ki*iu_value;at=int(np.argmin(abs(heights-selected['z_rel'])))
        components=dict(u=wind._qin_spectrum(frequencies,heights,mean,sigma,region,detail,{})[:,at].tolist(),
            v=wind._qin_transverse_spectrum(frequencies,heights,mean,sigma,sigma*wind._float(detail,{},'holland_iv_ratio',.75),region,detail,{})[:,at].tolist(),
            w=wind._qin_spectrum(frequencies,heights,mean,sigma*wind._float(detail,{},'holland_iw_ratio',.5),region,detail,{})[:,at].tolist())
        centers=[wind._holland_track_state(float(ti),detail,{},track)['center'].tolist() for ti in np.linspace(0,total,81)]
        locations=[]
        for p in route:
            local=wind._holland_site_wind(np.asarray([p['x'],p['y']]),state,detail,{})
            locations.append(dict(name=p['name'],x=p['x'],y=p['y'],speed10=local['speed10'],theta_deg=local['theta_deg']))
        track_info=dict(time_s=t,calculation_window=window,total_s=total,centers=centers,center=state['center'].tolist(),rmax=meta['rmax'],reference_site=site.tolist(),
            pc=state['pc'],speed10=meta['speed10'],theta_deg=theta,region=region,locations=locations,
            note='Profile uses the production reference site; local 10 m winds are shown separately / 剖面采用正式计算基准位置，局部10 m风速单列')
        sample_mean=float(actual_mean[point_id-1])
    else:raise ValueError('Unsupported wind preview case: '+case)
    mu=np.asarray([p.get('Topo_MU',1) for p in points]);kq=np.asarray([p.get('Topo_Kq',1) for p in points]);ki=np.asarray([p.get('Topo_KI',1) for p in points])
    spectrum={'frequencies':frequencies.tolist(),'components':components}
    # All coherence curves are obtained from the selected edition's production kernel.
    coherence={}
    for axis in ('longitudinal','lateral','vertical'):
        angle=math.radians(theta);unit={'longitudinal':[math.cos(angle),math.sin(angle),0], 'lateral':[-math.sin(angle),math.cos(angle),0],'vertical':[0,0,1]}[axis]
        pair=[dict(selected),dict(selected)]
        for key,delta in zip(('X','Y','Z'),unit):pair[1][key]+=50*delta
        if axis=='vertical':pair[1]['z_rel']+=50
        speeds=np.full(2,max(sample_mean,EPS))
        if case in ('normal_strong_wind','normal','ordinary'):
            metric,ubar,kind=wind._coherence_distance(pair,speeds,theta,detail,{})
            alpha=1 if kind=='davenport_3d_weighted_wind_axes' else float(detail.get('coh_alpha',16))
            decay=alpha*float(metric[0,1])/max(float(ubar[0,1]),EPS)
        else:
            prefix='typhoon_' if case in ('typhoon','multistage_typhoon') else 'holland_'
            metric=float(detail.get(prefix+'cy') or 7)*50 if axis=='lateral' else (float(detail.get(prefix+'cz') or 10)*50 if axis=='vertical' else 0)
            decay=metric/max(sample_mean,EPS)
        coherence[axis]=np.exp(-frequencies*decay).tolist()
    visible=heights<=maximum
    profile_mu=np.asarray([p.get('Topo_MU',1.) for p in profile])
    profile_kq=np.asarray([p.get('Topo_Kq',1.) for p in profile])
    profile_ki=np.asarray([p.get('Topo_KI',1.) for p in profile])
    segments,break_before=section_segments(heights[visible],height_breaks)
    return dict(case=case,point_id=point_id,profile=dict(heights=heights[visible].tolist(),base=base[visible].tolist(),corrected=mean[visible].tolist(),
        mu=profile_mu[visible].tolist(),kq=profile_kq[visible].tolist(),ki=profile_ki[visible].tolist(),segments=segments,break_before=break_before,boundaries=height_breaks,
        ground=selected['h_terrain'],x=selected['X'],y=selected['Y'],actual_clearance=selected['clearance'],actual_mean=sample_mean),
        spectrum=spectrum,coherence=dict(frequencies=frequencies.tolist(),curves=coherence,separation_m=50),sampling=sampling,
        points=point_table(points,mu,kq,ki,route),point_statistics=[dict(point_id=p['PointID'],mean=float(actual_mean[i]),iu=float(actual_iu[i]),lu=float(actual_lu[i])) for i,p in enumerate(points)],
        parameters=_geometry_parameters(points,detail,theta),track=track_info,stages=stages,warnings=warnings,
        valid_for_generation=not warnings,seed_mode=detail.get('seed_mode','fixed'),seed=detail.get('resolved_seed',detail.get('seed',2025)),history_generated=False)
