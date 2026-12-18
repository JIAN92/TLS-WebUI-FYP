"""Direction-dependent geometry shared by terrain previews and wind generation.

Analytical infinite-tail surfaces use a documented half-height equivalent slope.
The numerical surface itself is never changed by this approximation.
"""
from __future__ import annotations
import math
import numpy as np

VERSION=2
EPS=1e-9
TYPHOON_CASES={'typhoon','multistage_typhoon','typhoon_full_process','holland_track_typhoon'}
SHAPES={'bell3d':'hill','gaussian3d':'hill','cos2_3d':'hill','ridge_bell2d':'ridge','sinusoidal2d':'ridge','escarpment':'escarpment'}
CODE_VERSIONS={'cn_gb50009':'GB50009-2012','gb50009':'GB50009-2012','hk2019':'HK2019 A3','eu_en1991':'EN1991-1-4:2005+A1:2010 A.3','asce7':'ASCE7-16 26.8','aij':'AIJ user-supplied table coefficients'}

def val(detail,payload,key,default=None):
    value=detail.get(key,payload.get(key,default))
    return default if value is None or value=='' else value

def number(detail,payload,key,default=None):
    value=val(detail,payload,key,default)
    if value is None:raise ValueError('Terrain match requires parameter: '+key)
    result=float(value)
    if not math.isfinite(result):raise ValueError('Invalid terrain match parameter: '+key)
    return result

def vector(value):
    if isinstance(value,str):value=value.strip().strip('[]').replace(',',' ').replace(';',' ').split()
    try:result=np.asarray(value,float)
    except (ValueError,TypeError):raise ValueError('Invalid terrain match crest/origin') from None
    if result.shape!=(2,) or not np.isfinite(result).all():raise ValueError('Invalid terrain match crest/origin')
    return result

def mode(detail,payload=None):
    result=str(val(detail,payload or {},'terrain_match_mode','legacy'))
    if result not in {'auto','manual','legacy'}:raise ValueError('Unsupported terrain match mode: '+result)
    return result

def bypass(detail,payload=None):
    payload=payload or {}
    return str(val(detail,payload,'wind_case_type','normal_strong_wind')) in TYPHOON_CASES

def _width(shape,f,h,q,a,L):
    """Horizontal distance from local crest at a fraction f of local height."""
    if shape in ('bell3d','ridge_bell2d'):return np.sqrt(np.maximum((1+q)*(1/f-1)/a,0))
    if shape=='gaussian3d':return np.sqrt(-np.log(f)/a)*np.ones_like(h)
    if shape=='cos2_3d':
        r=4/math.pi*np.arccos(np.sqrt(np.clip(f*h/L,0,1)))
        return np.sqrt(np.maximum((r*r-q)/a,0))
    if shape=='sinusoidal2d':return 4/math.pi*np.arccos(math.sqrt(f))/np.sqrt(a)*np.ones_like(h)
    raise ValueError(shape)

def geometry(points,theta,detail,payload=None):
    payload=payload or {};n=len(points)
    from .terrain_catalog import validate_selection
    validate_selection(detail,payload,theta)
    code=str(val(detail,payload,'terrain_code_model','none')).lower()
    method=mode(detail,payload)
    kind=str(val(detail,payload,'terrain_type','peak')).lower()
    common=dict(method=method,code=code,standard=CODE_VERSIONS.get(code,code),theta_deg=float(theta),version=VERSION)
    xy=np.asarray([[p['X'],p['Y']] for p in points],float)
    d=np.array([math.cos(math.radians(theta)),math.sin(math.radians(theta))])
    if method=='manual':
        kind={'peak':'hill','hill':'hill','ridge':'ridge','slope':'escarpment','escarpment':'escarpment','flat':'flat','basin':'basin','valley_pass':'valley_pass'}.get(kind)
        if kind is None:raise ValueError('Unsupported manual terrain type')
        if kind in {'flat','basin','valley_pass'}:
            return dict(**common,kind=kind,shape='manual',origin=[0,0],H=np.zeros(n),Lu=np.ones(n),Ld=np.ones(n),Lh=np.ones(n),s=xy@d,psi=np.zeros(n),site_ratio=np.zeros(n),equivalent=True,assumption='user-selected empirical terrain category',parallel=False)
        origin=vector(val(detail,payload,'terrain_crest'))
        h=number(detail,payload,'terrain_h');lu=number(detail,payload,'terrain_lu');ld=number(detail,payload,'terrain_ld',lu)
        if h<=0 or lu<=0 or ld<=0:raise ValueError('Manual terrain geometry requires positive H/Lu/Ld')
        slope=number(detail,payload,'terrain_slope',h/lu)
        if slope<0:raise ValueError('Terrain slope must be nonnegative')
        s=(xy-origin)@d
        half=number(detail,payload,'terrain_lh') if code in {'asce7','asce_7'} else lu/2
        if half<=0:raise ValueError('Manual terrain geometry requires positive H/Lu/Ld/Lh')
        ratio=np.clip(1+s/lu,0,1) if kind=='escarpment' else np.clip(1-np.abs(s)/np.where(s<=0,lu,ld),0,1)
        return dict(**common,kind=kind,shape='manual',origin=origin.tolist(),H=np.full(n,h),Lu=np.full(n,lu),Ld=np.full(n,ld),Lh=np.full(n,half),s=s,
            psi=np.full(n,slope),site_ratio=ratio,equivalent=True,assumption='user-supplied equivalent terrain',parallel=False)
    if method!='auto':raise ValueError('Legacy terrain geometry must use the compatibility calculation')
    elevation=str(val(detail,payload,'elevation_model','flat'))
    if elevation=='flat':
        return dict(**common,kind='flat',shape='flat',origin=[0,0],H=np.zeros(n),Lu=np.ones(n),Ld=np.ones(n),Lh=np.ones(n),s=np.zeros(n),psi=np.zeros(n),site_ratio=np.zeros(n),equivalent=False,assumption='flat surface',parallel=False)
    if elevation!='analytic':raise ValueError('Automatic terrain matching requires an analytical surface; use explicit manual geometry for elevation interpolation/table')
    shape=str(val(detail,payload,'terrain_shape','bell3d'));kind=SHAPES.get(shape)
    if kind is None:raise ValueError('Unsupported analytical terrain match shape: '+shape)
    H=number(detail,payload,'terrain_h',0);lx=number(detail,payload,'terrain_lx',300);ly=number(detail,payload,'terrain_ly',lx)
    if H<0 or lx<=0 or ly<=0:raise ValueError('Analytical terrain matching requires nonnegative H and positive lengths')
    origin=vector(val(detail,payload,'terrain_origin',[0,0]));angle=math.radians(number(detail,payload,'terrain_ridge_axis_deg',90))
    e=np.array([math.cos(angle),math.sin(angle)]);f=np.array([-e[1],e[0]])
    p=xy-origin;xp=p@e;yp=p@f;u=float(d@e);v=float(d@f)
    parallel=kind in {'ridge','escarpment'} and abs(u)<1e-8
    if parallel:
        return dict(**common,kind=kind,shape=shape,origin=origin.tolist(),H=np.zeros(n),Lu=np.ones(n),Ld=np.ones(n),Lh=np.ones(n),s=np.zeros(n),psi=np.zeros(n),site_ratio=np.zeros(n),equivalent=False,assumption='flow parallel to uniform two-dimensional terrain',parallel=True)
    if kind=='escarpment':
        if u<0 and H>0:raise ValueError('Automatic escarpment matching requires uphill approach; reversed approach needs explicit manual geometry')
        Lh=.3*lx/max(u,EPS);s=xp/max(u,EPS)-Lh
        h=np.full(n,H);lu=np.full(n,2*Lh);lh=np.full(n,Lh)
        psi=np.full(n,.25*H/(.15*lx/max(u,EPS)*math.log(3)))
        ratio=1/(1+np.exp(-np.clip(xp/(.15*lx),-700,700)))
        # HK must obtain its crest, site-height ratio and quarter-height slope
        # from one section. Mixing the sigmoid ratio with its tangent crest
        # gives different upwind/downwind limits whenever H/Lx is changed.
        if code in {'hk2019','hk_2019','hongkong2019'}:
            psi=np.divide(h,lu,out=np.zeros(n),where=lu>EPS)
            ratio=np.clip(1+s/lu,0,1)
        return dict(**common,kind=kind,shape=shape,origin=(origin+e*.3*lx).tolist(),H=h,Lu=lu,Ld=lu.copy(),Lh=lh,s=s,psi=psi,site_ratio=ratio,equivalent=True,assumption='sigmoid: half-height tangent section, crest at x-prime=0.3Lx; HK slope and site ratio use this same section',parallel=False)
    a=u*u/lx**2+(v*v/ly**2 if kind=='hill' else 0)
    b=xp*u/lx**2+(yp*v/ly**2 if kind=='hill' else 0)
    q=np.maximum(xp*xp/lx**2+(yp*yp/ly**2 if kind=='hill' else 0)-b*b/a,0)
    s=b/a
    if shape in ('bell3d','ridge_bell2d'):h=H/(1+q)
    elif shape=='gaussian3d':h=H*np.exp(-q)
    elif shape=='cos2_3d':h=np.where(q<4,H*np.cos(math.pi*np.sqrt(q)/4)**2,0.)
    else:h=np.full(n,H)
    lh=_width(shape,.5,h,q,a,H if H>0 else 1)
    lu=np.sqrt(np.maximum((4-q)/a,0)) if shape=='cos2_3d' else (2/np.sqrt(a)*np.ones(n) if shape=='sinusoidal2d' else 2*lh)
    # Exact quarter-height secants; maximise within the upper half of the surface.
    psi=np.zeros(n)
    for low in np.linspace(.5,.75,257):
        width=_width(shape,float(low),h,q,a,H if H>0 else 1)-_width(shape,float(low+.25),h,q,a,H if H>0 else 1)
        psi=np.maximum(psi,np.divide(.25*h,width,out=np.zeros(n),where=width>EPS))
    ratio=np.maximum(0,1-(np.abs(s)/np.maximum(lu,EPS)))
    if shape in ('bell3d','ridge_bell2d'):ratio=1/(1+q+a*s*s)*(1+q)
    elif shape=='gaussian3d':ratio=np.exp(-a*s*s)
    elif shape=='cos2_3d':ratio=np.divide(np.where(q+a*s*s<4,H*np.cos(math.pi*np.sqrt(q+a*s*s)/4)**2,0.),h,out=np.zeros(n),where=h>EPS)
    elif shape=='sinusoidal2d':ratio=np.where(np.abs(s)<lu,np.cos(math.pi*s*np.sqrt(a)/4)**2,0.)
    return dict(**common,kind=kind,shape=shape,origin=origin.tolist(),H=h,Lu=lu,Ld=lu.copy(),Lh=lh,s=s,psi=psi,site_ratio=ratio,
        equivalent=shape in {'bell3d','gaussian3d','ridge_bell2d'},assumption='local wind-direction section; half-height equivalent toe distance=2Lhalf' if shape in {'bell3d','gaussian3d','ridge_bell2d'} else 'finite analytical toe/crest geometry',parallel=False)

def info(g):
    result={key:g[key] for key in ('method','code','standard','theta_deg','version','kind','shape','origin','equivalent','assumption','parallel')}
    for key in ('H','Lu','Ld','Lh','psi'):
        a=np.asarray(g[key]);result[key]=float(a[0]) if len(a) else 0;result[key+'_range']=[float(a.min()),float(a.max())] if len(a) else [0.,0.]
    return result

def _A(t):return .1552*t**4-.8575*t**3+1.8133*t**2-1.9115*t+1.0124
def _Bu(t):return .3542*t**2-1.0577*t+2.6456
def _Bd(t):return -.3056*t**2+1.0212*t-1.7637

def _escarp_s(x,z,crest):
    t=np.log10(np.maximum(z,.1));r=np.log10(np.maximum(x,.1))
    A=-1.3420*t**3-.8222*t**2+.4609*t-.0791
    B=-1.0196*t**3-.8910*t**2+.5343*t-.1156
    C=.8030*t**3+.4236*t**2-.5738*t+.1606
    value=A*r*r+B*r+C
    edge=A-B+C
    value=np.where(x<.1,crest+(edge-crest)*np.maximum(x,0)/.1,value)
    return np.where((x>=0)&(x<=3.5)&(z<=2),np.maximum(value,0),0)

def factors(points,z,theta,detail,payload=None):
    payload=payload or {};n=len(points);one=np.ones(n)
    code=str(val(detail,payload,'terrain_code_model','none')).lower()
    if code in {'none','off',''} or not val(detail,payload,'terrain_enabled',False):return one,one,one,{'method':mode(detail,payload),'kind':'flat','code':code,'theta_deg':float(theta)}
    g=geometry(points,theta,detail,payload);h=g['H'];lu=np.maximum(g['Lu'],EPS);ld=np.maximum(g['Ld'],EPS);lh=np.maximum(g['Lh'],EPS);s=g['s'];kind=g['kind'];z=np.maximum(np.asarray(z,float),0)
    matched=info(g);active=h>EPS
    if kind=='flat' or g['parallel']:return one,one,one,matched
    if kind in {'basin','valley_pass'}:
        if code not in {'cn_gb50009','gb50009'}:raise ValueError('Basin/pass empirical factors are supported only by the explicit GB manual branch')
        kq=number(detail,payload,'basin_kq' if kind=='basin' else 'valley_pass_kq',.85 if kind=='basin' else 1.35)
        if not (.75<=kq<=.85 if kind=='basin' else 1.20<=kq<=1.50):raise ValueError('GB basin/pass factor outside its stated range')
        if kind=='valley_pass':matched['assumption']='user confirms wind aligned with pass axis'
        return one*math.sqrt(kq),one*kq,one,matched
    if not np.any(active):return one,one,one,matched
    safe_h=np.maximum(h,EPS)
    if code in {'cn_gb50009','gb50009'}:
        slope=np.minimum(h/lu,.3)
        if g['method']=='manual':slope=np.minimum(g['psi'],.3)
        c=1.4 if kind=='escarpment' else 2.2
        top=(1+c*slope*(1-np.minimum(z,2.5*h)/(2.5*safe_h)))**2
        # GB Fig 8.2.2: hill A-B=d1, B-C=d2; escarpment A-B=d, B-C=4d.
        down=4*lu if kind=='escarpment' else ld
        pos=np.clip(np.where(s<=0,1+s/lu,1-s/down),0,1)
        kq=1+pos*(top-1);matched.update(native_type='slope' if kind=='escarpment' else 'peak',influence_up=float(lu[0]),influence_down=float(down[0]),slope=float(slope[0]))
        return np.sqrt(kq),kq,one,matched
    if code in {'eu_en1991','en1991','eurocode','eurocode_en1991'}:
        phi=h/lu;le=np.where(phi>.3,h/.3,lu);t=z/np.maximum(le,EPS)
        pos=np.where(s<=0,_A(t)*np.exp(np.clip(_Bu(t)*s/lu,-700,0)),_A(t)*np.exp(np.clip(_Bd(t)*s/ld,-700,0)))
        if kind=='escarpment':pos=np.where(s>0,_escarp_s(s/np.maximum(le,EPS),t,_A(t)),pos)
        valid=(t<=2)&np.where(s<=0,s/lu>=-1.5,(s/np.maximum(le,EPS)<=3.5) if kind=='escarpment' else s/ld<=2)
        pos=np.where(valid,np.maximum(pos,0),0)
        mu=np.where((phi>.05)&active,1+np.minimum(2*phi,.6)*pos,1)
        matched.update(native_type=kind,effective_length=float(le[0]),slope=float(phi[0]),influence_up=float(1.5*lu[0]),influence_down=float(3.5*le[0] if kind=='escarpment' else 2*ld[0]),formula='Annex A.3 A.1-A.13; full stated empirical ranges')
        return mu,mu**2,one,matched
    if code in {'hk2019','hk_2019','hongkong2019'}:
        if g['method']=='auto' and kind=='hill':raise ValueError('HK2019 automatic matching requires a 2D ridge/escarpment; 3D hills require explicit equivalent-section confirmation')
        psi=np.minimum(g['psi'],.3);t=z*psi/safe_h;site=g['site_ratio']
        # HK A3-4 has 2.6465; EN A.6 has 2.6456.
        hill=np.where(s<=0,_A(t)*np.exp(-(_Bu(t)+.0009)*(1-site)),_A(t)*np.exp(_Bd(t)*(1-site)))
        hill=np.where((site>=.5)&(t<=2),np.maximum(hill,0),0)
        esc=_escarp_s(s*psi/safe_h,t,_A(t))
        pos=np.where(s<=0,hill,np.minimum(hill,esc) if kind!='escarpment' else np.minimum(_A(t)*np.exp(_Bd(t)*(1-site)),esc))
        pos=np.where((s<=0)|(s<1.5*safe_h/np.maximum(psi,EPS)),pos,0)
        iv=number(detail,payload,'hk_iv_z',.16)
        if iv<0:raise ValueError('HK turbulence intensity must be nonnegative')
        kq=np.where((g['psi']>.05)&active,(1+2*psi*pos/(1+3.7*iv))**2,1.)
        up=lu/2 if g['method']=='manual' or kind=='escarpment' else lh
        down=1.5*safe_h/np.maximum(psi,EPS)
        if kind!='escarpment':down=np.minimum(down,ld/2 if g['method']=='manual' else lh)
        matched.update(native_type=kind,slope=float(g['psi'][0]),effective_slope=float(psi[0]),influence_up=float(up[0]),influence_down=float(down[0]),formula='HK2019 Appendix A3-1 to A3-11')
        return np.sqrt(kq),kq,one,matched
    if code in {'asce7','asce_7'}:
        exposure=str(val(detail,payload,'asce_exposure','C')).upper()
        if exposure not in {'B','C','D'}:raise ValueError('Invalid ASCE exposure')
        if g['method']=='auto':
            a=math.radians(theta-number(detail,payload,'terrain_ridge_axis_deg',90))
            if kind=='hill':
                lx=number(detail,payload,'terrain_lx',300);ly=number(detail,payload,'terrain_ly',lx)
                if abs(lx-ly)>1e-6*max(lx,ly):raise ValueError('ASCE automatic 3D hill requires an axisymmetric analytical surface')
            elif abs(math.sin(a))>1e-6:raise ValueError('ASCE automatic ridge/escarpment requires wind normal to the terrain axis')
        ratios,gamma,up,down=((.75,.85,.95),2.5,1.5,4.) if kind=='escarpment' else (((.95,1.05,1.15),4.,1.5,1.5) if kind=='hill' else ((1.30,1.45,1.55),3.,1.5,1.5))
        k1=ratios[0 if exposure=='B' else 2 if exposure=='D' else 1]*np.minimum(h/lh,.5)
        length=np.maximum(lh,2*h);mu_side=np.where(s<=0,up,down)
        k2=np.maximum(0,1-np.abs(s)/(mu_side*length));k3=np.exp(-gamma*z/length)
        valid=active&(h/lh>=.2)&(h>=(18 if exposure=='B' else 4.5))
        if kind!='escarpment':valid&=g['site_ratio']>=.5
        kq=np.where(valid,(1+k1*k2*k3)**2,1.)
        matched.update(native_type=kind,effective_length=float(length[0]),formula='ASCE7-16 26.8 Kzt=(1+K1 K2 K3)^2; isolated analytical feature')
        return np.sqrt(kq),kq,one,matched
    if code in {'aij','aij_rlb'}:
        if kind not in {'ridge','escarpment'}:raise ValueError('AIJ coefficient interface requires a 2D ridge/escarpment')
        for key in ('aij_c1','aij_c2','aij_c3','aij_ei'):number(detail,payload,key)
        c1=number(detail,payload,'aij_c1');c2=number(detail,payload,'aij_c2');c3=number(detail,payload,'aij_c3');ki=number(detail,payload,'aij_ei')
        if c1<1 or c2<0 or ki<=0:raise ValueError('Invalid AIJ user-supplied coefficients')
        r=z/safe_h-c3;mu=np.maximum(1,(c1-1)*(c2*r+1)*np.exp(-c2*r)+1)
        matched.update(native_type=kind,assumption='AIJ table coefficients explicitly supplied by user; no inferred table values')
        return mu,mu**2,one*ki,matched
    raise ValueError('Automatic terrain matching does not support coefficient model: '+code)

def section_breakpoints(points,theta,detail,height=10.,vertical=False):
    """Critical coordinates of the production formulas, with explicit jump sides.

    `closed_side` identifies the segment containing an exact domain boundary.
    This is plotting metadata; factors are never smoothed or interpolated here.
    """
    if bypass(detail) or mode(detail)=='legacy' or not val(detail,{},'terrain_enabled',False):return []
    code=str(val(detail,{},'terrain_code_model','none')).lower()
    if code not in {'cn_gb50009','gb50009','eu_en1991','en1991','eurocode','eurocode_en1991','hk2019','hk_2019','hongkong2019'}:return []
    g=geometry(points,theta,detail);h=float(g['H'][0]);lu=float(g['Lu'][0]);ld=float(g['Ld'][0]);lh=float(g['Lh'][0]);kind=g['kind']
    if h<=EPS or g['parallel'] or kind in {'flat','basin','valley_pass'}:return []
    def mark(at,jump=False,closed='right',label='formula_change'):
        return dict(coordinate=float(at),discontinuous=jump,closed_side=closed,kind=label)
    if code in {'cn_gb50009','gb50009'}:
        return [mark(2.5*h)] if vertical else [mark(-lu),mark(0),mark(4*lu if kind=='escarpment' else ld)]
    if code in {'eu_en1991','en1991','eurocode','eurocode_en1991'}:
        if h/lu<=.05:return []
        le=max(lu,h/.3)
        if vertical:return [mark(.1*le),mark(2*le,True,'left','code_boundary')]
        if height>2*le:return []
        result=[mark(-1.5*lu,True,label='code_boundary'),mark(0)]
        if kind=='escarpment':result.extend([mark(.1*le),mark(3.5*le,True,'left','code_boundary')])
        else:result.append(mark(2*ld,True,'left','code_boundary'))
        return result
    psi=min(float(g['psi'][0]),.3)
    if float(g['psi'][0])<=.05:return []
    if vertical:return [mark(.1*h/psi),mark(2*h/psi,True,'left','code_boundary')]
    if height>2*h/psi:return []
    up=lu/2 if g['method']=='manual' or kind=='escarpment' else lh
    down=1.5*h/psi;closed='right'
    if kind!='escarpment':
        half=ld/2 if g['method']=='manual' else lh
        if half<down:down=half;closed='left'
    result=[mark(-up,True,label='code_boundary'),mark(0),mark(down,True,closed,'code_boundary')]
    if kind=='escarpment' and .1*h/psi<down:result.append(mark(.1*h/psi))
    return sorted(result,key=lambda item:item['coordinate'])

def sample_section(values,breakpoints,low,high):
    """Include exact formula changes and both one-sided neighbourhoods."""
    span=max(high-low,1.);epsilon=span*1e-8
    extra=[p['coordinate']+delta for p in breakpoints for delta in (-epsilon,0,epsilon) if low<=p['coordinate']+delta<=high]
    return np.unique(np.r_[np.asarray(values,float),extra])

def section_segments(values,breakpoints):
    values=np.asarray(values,float);segments=np.zeros(len(values),dtype=int)
    for item in breakpoints:
        if item['discontinuous']:
            boundary=item['coordinate']
            segments+=(values>=boundary if item['closed_side']=='right' else values>boundary)
    return segments.tolist(),np.r_[False,np.diff(segments)!=0].tolist() if len(values) else []
