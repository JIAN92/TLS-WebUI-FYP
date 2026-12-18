"""One catalogue for analytical morphology, UI choices and production guards."""
import math

VERSION = 2
CODES = ['CN_GB50009', 'EU_EN1991', 'HK2019']
SHAPES = {
 'bell3d': dict(kind='hill', labels=['孤立山丘（三维钟形）','Isolated hill (3D bell)','孤立山丘（三維鐘形）'], equivalent=True),
 'gaussian3d': dict(kind='hill', labels=['孤立山丘（三维高斯）','Isolated hill (3D Gaussian)','孤立山丘（三維高斯）'], equivalent=True),
 'cos2_3d': dict(kind='hill', labels=['孤立山丘（三维余弦平方）','Isolated hill (3D cosine squared)','孤立山丘（三維餘弦平方）'], equivalent=False),
 'ridge_bell2d': dict(kind='ridge', labels=['二维山脊（钟形）','2D ridge (bell)','二維山脊（鐘形）'], equivalent=True),
 'sinusoidal2d': dict(kind='ridge', labels=['二维山脊（单峰余弦）','2D ridge (single cosine crest)','二維山脊（單峰餘弦）'], equivalent=False),
 'escarpment': dict(kind='escarpment', labels=['山坡 / 阶坎（平滑过渡）','Slope / escarpment (smooth transition)','山坡 / 階坎（平滑過渡）'], equivalent=True),
}
KINDS = {
 'hill': dict(labels=['孤立山丘','Isolated hill','孤立山丘'], codes={'CN_GB50009':['山峰','Peak','山峰'],'EU_EN1991':['山丘','Hill','山丘']}),
 'ridge': dict(labels=['二维山脊','2D ridge','二維山脊'], codes={'CN_GB50009':['山峰剖面（等效）','Peak section (equivalent)','山峰剖面（等效）'],'EU_EN1991':['二维山脊','2D ridge','二維山脊'],'HK2019':['二维山脊','2D ridge','二維山脊']}),
 'escarpment': dict(labels=['山坡 / 阶坎','Slope / escarpment','山坡 / 階坎'], codes={'CN_GB50009':['山坡','Slope','山坡'],'EU_EN1991':['阶坎','Escarpment','階坎'],'HK2019':['阶坎','Escarpment','階坎']}),
 'flat': dict(labels=['平地','Flat','平地'], codes={code:['无附加修正','No additional correction','無附加修正'] for code in CODES}),
}

def catalogue():
 return dict(version=VERSION,codes=CODES,shapes=SHAPES,kinds=KINDS,direction_convention='global_positive_x_counterclockwise_flow_to',escarpment_approach='uphill_only')

def validate_selection(detail, payload=None, theta=None):
 """Apply the new selection policy; historical v1 settings retain their formulas."""
 payload=payload or {}
 validate_direction(detail,payload)
 def value(key,default=None): return detail.get(key,payload.get(key,default))
 if int(value('terrain_match_version',1) or 1)<VERSION: return
 if not value('terrain_enabled',False): return
 if str(value('wind_case_type','normal_strong_wind')) in {'typhoon','multistage_typhoon','typhoon_full_process','holland_track_typhoon'}: return
 code=str(value('terrain_code_model','none'))
 if code in ('none',''): return
 if code not in CODES: raise ValueError('New terrain configuration supports only GB50009, EN1991 and HK2019')
 if value('elevation_model')=='flat' and str(value('terrain_match_mode','auto'))!='auto':
  raise ValueError('Analytical and flat surfaces require automatic matching in new terrain configurations')
 if value('elevation_model')!='analytic': return
 shape=str(value('terrain_shape','bell3d'))
 if shape not in SHAPES: raise ValueError('Unsupported analytical terrain match shape: '+shape)
 if code not in KINDS[SHAPES[shape]['kind']]['codes']:
  raise ValueError('HK2019 is unavailable for analytical 3D hills; select GB50009 or EN1991')
 if str(value('terrain_match_mode','auto'))!='auto':
  raise ValueError('Analytical and flat surfaces require automatic matching in new terrain configurations')
 if shape=='escarpment' and str(value('terrain_match_mode','auto'))=='auto':
  direction=float(theta if theta is not None else value('theta_deg',0)); axis=float(value('terrain_ridge_axis_deg',90) or 0)
  height=float(value('terrain_h',0) or 0)
  if math.cos(math.radians(direction-axis)) < -1e-8 and height>0:
   raise ValueError('Automatic escarpment matching requires uphill approach; reversed approach needs explicit manual geometry')

def validate_direction(detail, payload=None):
 payload=payload or {}
 def value(key,default=None):return detail.get(key,payload.get(key,default))
 if value('source_type')=='cfd_velocity':return
 if str(value('wind_case_type','normal_strong_wind'))!='normal_strong_wind':return
 if not value('wind_direction_required',False) and int(value('terrain_match_version',1) or 1)<VERSION:return
 raw=value('input_angle_value',value('theta_deg'))
 if raw is None or isinstance(raw,str) and not raw.strip():raise ValueError('Enter the user-defined ordinary-wind direction angle')
 try:angle=float(raw)
 except (TypeError,ValueError):raise ValueError('User-defined wind direction angle must be finite') from None
 if not math.isfinite(angle):raise ValueError('User-defined wind direction angle must be finite')
