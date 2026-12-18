"""Geometry, clearance, zoning and seed rules shared by preview and generation."""
from __future__ import annotations
import copy
import math
import numpy as np

EPS = 1.0e-6
GROUND_TOL = 1.0e-6
TERRAIN_FIELDS = {
    'enabled':'terrain_enabled', 'elevation_model':'elevation_model', 'shape':'terrain_shape',
    'origin':'terrain_origin', 'ridge_axis_deg':'terrain_ridge_axis_deg', 'H':'terrain_h',
    'Lx':'terrain_lx', 'Ly':'terrain_ly', 'Lu':'terrain_lu', 'Ld':'terrain_ld', 'slope':'terrain_slope',
    'crest':'terrain_crest', 'code_model':'terrain_code_model', 'terrain_type':'terrain_type',
    'custom_elevation_points':'custom_elevation_points', 'custom_elevation_method':'custom_elevation_method',
    'case_interpolation_method':'terrain_case_interpolation_method', 'route_point_source':'terrain_route_point_source',
    'foundation_pads_enabled':'terrain_foundation_pads_enabled', 'foundation_pad_half_width':'terrain_foundation_pad_half_width',
    'foundation_transition_width':'terrain_foundation_transition_width', 'zones':'terrain_zones'
}

def terrain_from_detail(detail, payload=None):
    payload=payload or {}
    result={k:detail.get(v,payload.get(v)) for k,v in TERRAIN_FIELDS.items()}
    defaults=dict(enabled=False,elevation_model='case_linear',shape='bell3d',origin=[0,0],ridge_axis_deg=90,
                  H=0,Lx=300,Ly=None,case_interpolation_method='linear',route_point_source='tower_bases',
                  foundation_pads_enabled=False,foundation_pad_half_width=6,foundation_transition_width=4,zones=[])
    for key,value in defaults.items():
        if result.get(key) in (None,''):result[key]=value
    if result['Ly'] in (None,''):result['Ly']=result['Lx']
    for key,default in [('H',0),('Lx',300),('Ly',float(result['Lx']))]:
        value=float(result[key])
        if not math.isfinite(value) or value<0:raise ValueError('Invalid terrain parameter: '+key)
        result[key]=value if value>0 else default
    return result

def route_station(x, y, route):
    query=np.column_stack((np.asarray(x,float).ravel(),np.asarray(y,float).ravel()))
    xy=np.asarray([[float(p.get('x',0)),float(p.get('y',0))] for p in route],float)
    if len(xy)<2:return np.zeros(len(query))
    vectors=np.diff(xy,axis=0);lengths=np.linalg.norm(vectors,axis=1)
    stations=np.r_[0,np.cumsum(lengths)]
    distance=np.full(len(query),np.inf);out=np.zeros(len(query))
    for i,v in enumerate(vectors):
        t=np.clip((query-xy[i])@v/max(float(v@v),EPS**2),0,1)
        d=np.sum((query-xy[i]-t[:,None]*v)**2,axis=1)
        update=d<distance;distance[update]=d[update];out[update]=stations[i]+t[update]*lengths[i]
    return out

def checked_zones(zones):
    if not zones:return []
    if not isinstance(zones,list):raise ValueError('Terrain zones must be a list')
    seen=set();out=[]
    for index,item in enumerate(zones):
        if not isinstance(item,dict):raise ValueError('Invalid terrain zone')
        zone=copy.deepcopy(item);name=str(zone.get('name') or f'Zone {index+1}')
        if name in seen:raise ValueError('Duplicate terrain zone: '+name)
        seen.add(name);zone['name']=name
        if zone.get('polygon'):
            polygon=np.asarray(zone['polygon'],float)
            if polygon.ndim!=2 or polygon.shape[1]!=2 or len(polygon)<3 or not np.isfinite(polygon).all():
                raise ValueError('Zone polygon requires at least three finite x/y points: '+name)
            area=abs(float(np.sum(polygon[:,0]*np.roll(polygon[:,1],-1)-polygon[:,1]*np.roll(polygon[:,0],-1))))/2
            if area<=EPS:raise ValueError('Zone polygon has zero area: '+name)
        else:
            a=float(zone.get('station_start',0));b=float(zone.get('station_end',0))
            if not math.isfinite(a+b) or a<0 or b<=a:raise ValueError('Invalid zone station interval: '+name)
            zone.update(station_start=a,station_end=b)
        values=zone.get('values') or {}
        if not isinstance(values,dict):raise ValueError('Invalid zone parameters: '+name)
        if any(k not in TERRAIN_FIELDS or k=='zones' for k in values):raise ValueError('Unsupported zone parameter: '+name)
        out.append(zone)
    for i,a in enumerate(out):
        for b in out[i+1:]:
            if not a.get('polygon') and not b.get('polygon') and max(a['station_start'],b['station_start'])<min(a['station_end'],b['station_end']):
                raise ValueError('Overlapping terrain station regions: '+a['name']+' / '+b['name'])
    return out

def zone_indices(x,y,route,zones):
    x=np.asarray(x,float).ravel();y=np.asarray(y,float).ravel()
    zones=checked_zones(zones);index=np.full(len(x),-1,int)
    station=route_station(x,y,route)
    route_end=sum(math.hypot(float(b.get('x',0))-float(a.get('x',0)),float(b.get('y',0))-float(a.get('y',0))) for a,b in zip(route,route[1:]))
    for i,zone in enumerate(zones):
        if zone.get('polygon'):
            polygon=np.asarray(zone['polygon'],float);inside=np.zeros(len(x),bool);boundary=np.zeros(len(x),bool)
            for a,b in zip(polygon,np.roll(polygon,-1,axis=0)):
                crossing=(a[1]>y)!=(b[1]>y)
                dy=b[1]-a[1]
                intercept=(b[0]-a[0])*(y-a[1])/(dy if abs(dy)>EPS else EPS)+a[0]
                inside^=crossing&(x<intercept)
                v=b-a;t=np.clip(((x-a[0])*v[0]+(y-a[1])*v[1])/max(float(v@v),EPS**2),0,1)
                boundary|=(x-a[0]-t*v[0])**2+(y-a[1]-t*v[1])**2<=GROUND_TOL**2
            mask=inside|boundary
        else:
            mask=(station>=zone['station_start'])&(station<zone['station_end'])
            if abs(zone['station_end']-route_end)<=GROUND_TOL:mask|=np.abs(station-route_end)<=GROUND_TOL
        # Shared polygon edges are assigned to the first region; interiors may not overlap.
        conflict=mask&(index>=0)
        if np.any(conflict if not zone.get('polygon') else conflict&~boundary):raise ValueError('Overlapping terrain zones at queried points: '+zone['name'])
        index[mask&(index<0)]=i
    return index

def zone_detail(base,zone):
    out=copy.deepcopy(base);out.pop('terrain_zones',None)
    for key,value in (zone.get('values') or {}).items():
        if value not in (None,''):out[TERRAIN_FIELDS[key]]=value
    return out

def relative_heights(z,ground,points=None):
    raw=np.asarray(z,float)-np.asarray(ground,float)
    bad=np.flatnonzero(raw < -GROUND_TOL)
    if len(bad):
        rows=[]
        for i in bad[:8]:
            p=points[i] if points else {}
            rows.append(f"P{p.get('PointID',i+1)} {p.get('tower_name') or p.get('span_name') or p.get('part_name','')} "
                        f"({float(p.get('X',0)):.6g}, {float(p.get('Y',0)):.6g}): Z={float(np.asarray(z)[i]):.6g}, "
                        f"ground={float(np.asarray(ground)[i]):.6g}, clearance={raw[i]:.6g} m")
        raise ValueError('Negative ground clearance / 负离地高度: '+'; '.join(rows))
    return np.where(np.abs(raw)<=GROUND_TOL,0.,raw)

def mean_profile(z,reference,z_ref,z0,kind='loglaw',alpha=.16):
    z=np.asarray(z,float)
    if np.any(z < -GROUND_TOL):raise ValueError('Negative profile height')
    if reference<0 or z_ref<=0 or z0<=0:raise ValueError('Invalid mean-profile parameters')
    if kind in ('constant','uniform','constant_stage'):return np.where(z>GROUND_TOL,reference,0.)
    if kind in ('power','powerlaw','power_law'):
        if alpha<0:raise ValueError('Power-law exponent must be nonnegative')
        return np.where(z>GROUND_TOL,reference*(np.maximum(z,EPS)/z_ref)**alpha,0.)
    if kind not in ('loglaw','log_law','logarithmic','loglaw_scaled'):raise ValueError('Unsupported mean profile: '+str(kind))
    if z_ref<=z0:raise ValueError('Reference height must exceed roughness length')
    # The logarithmic profile is extrapolated to zero at z0. Below this boundary
    # it supplies zero wind, never a fabricated 1 m profile height or negative speed.
    return np.where(z>z0,reference*np.log(np.maximum(z,z0)/z0)/math.log(z_ref/z0),0.)

def resolve_seed(detail):
    out=copy.deepcopy(detail)
    if out.get('source_type')=='cfd_velocity':return out
    case=str(out.get('wind_case_type','normal_strong_wind'))
    key='holland_seed' if case in ('typhoon_full_process','holland_track_typhoon') else ('typhoon_seed' if case in ('typhoon','multistage_typhoon') else 'seed')
    if out.get('seed_mode','fixed')=='random':
        seed=int(np.random.SeedSequence().generate_state(1)[0])
    else:
        value=out.get(key,out.get('seed',2025))
        if value in (None,''):
            if out.get('seed_mode')=='fixed':raise ValueError('Specified seed requires an integer value')
            value=2025
        seed=int(value)
        if float(value)!=seed or not 0<=seed<=4294967295:raise ValueError('Seed must be an integer from 0 to 4294967295')
    out.update(seed=seed,resolved_seed=seed,seed_resolved=True)
    out[key]=seed
    return out
