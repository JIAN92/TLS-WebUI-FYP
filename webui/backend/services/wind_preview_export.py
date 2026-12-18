"""Export production preview results through the bundled XLSX template.

The template supplies formatting. Only standard-library OOXML serialization is
needed at runtime, so exports also work in the standalone portable executable.
"""
from __future__ import annotations
import io,math,re,zipfile
from xml.etree import ElementTree as ET
from ..utils.paths import FRONTEND_DIR
from .wind_parameter_preview import preview_terrain_factors,preview_wind_parameters

NS='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
REL='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
ET.register_namespace('',NS);ET.register_namespace('r',REL)
def tag(name):return '{'+NS+'}'+name
def text(value):return re.sub(r'[\x00-\x08\x0b\x0c\x0e-\x1f]','',str(value))
def col(index):
    out=''
    while index:index,rem=divmod(index-1,26);out=chr(65+rem)+out
    return out

def workbook_bytes(sheets):
    with zipfile.ZipFile(FRONTEND_DIR/'preview-export-template.xlsx') as template:
        sample=ET.fromstring(template.read('xl/worksheets/sheet1.xml'))
        cells={p.attrib['r']:p.attrib.get('s','0') for p in sample.iter(tag('c'))}
        styles=dict(header=cells['A1'],number=cells['A2'],string=cells['B2'])
        book=ET.fromstring(template.read('xl/workbook.xml'))
        book_sheets=book.find(tag('sheets'))
        replacements={}
        for index,(name,headers,rows) in enumerate(sheets,1):
            node=book_sheets[index-1];node.set('name',name)
            root=ET.Element(tag('worksheet'))
            ET.SubElement(root,tag('dimension'),ref='A1:'+col(len(headers))+str(len(rows)+1))
            views=ET.SubElement(root,tag('sheetViews'));view=ET.SubElement(views,tag('sheetView'),workbookViewId='0',showGridLines='0')
            ET.SubElement(view,tag('pane'),ySplit='1',topLeftCell='A2',activePane='bottomLeft',state='frozen')
            ET.SubElement(root,tag('sheetFormatPr'),defaultRowHeight='23')
            columns=ET.SubElement(root,tag('cols'))
            for c,header in enumerate(headers,1):
                width=max(18,min(42,12+len(header)*.6))
                if name in ('Inputs','输入参数','輸入參數'):width=40 if c==1 else 76
                ET.SubElement(columns,tag('col'),min=str(c),max=str(c),width=str(width),customWidth='1')
            data=ET.SubElement(root,tag('sheetData'))
            for ri,row in enumerate([headers,*rows],1):
                rn=ET.SubElement(data,tag('row'),r=str(ri),ht='42' if ri==1 else '23',customHeight='1')
                for ci,value in enumerate(row,1):
                    if value is None:continue
                    cell=ET.SubElement(rn,tag('c'),r=col(ci)+str(ri))
                    cell.set('s',styles['header'] if ri==1 else styles['number'] if isinstance(value,(int,float)) and not isinstance(value,bool) else styles['string'])
                    if isinstance(value,bool):cell.set('t','b');ET.SubElement(cell,tag('v')).text='1' if value else '0'
                    elif isinstance(value,(int,float)):
                        if not math.isfinite(value):raise ValueError('Non-finite preview value cannot be exported')
                        ET.SubElement(cell,tag('v')).text=repr(value)
                    else:
                        cell.set('t','inlineStr');s=ET.SubElement(cell,tag('is'));t=ET.SubElement(s,tag('t'));t.set('{http://www.w3.org/XML/1998/namespace}space','preserve');t.text=text(value)
            ET.SubElement(root,tag('autoFilter'),ref='A1:'+col(len(headers))+str(len(rows)+1))
            replacements['xl/worksheets/sheet'+str(index)+'.xml']=ET.tostring(root,encoding='utf-8',xml_declaration=True)
        replacements['xl/workbook.xml']=ET.tostring(book,encoding='utf-8',xml_declaration=True)
        result=io.BytesIO()
        with zipfile.ZipFile(result,'w',zipfile.ZIP_DEFLATED) as archive:
            for item in template.infolist():archive.writestr(item.filename,replacements.get(item.filename,template.read(item.filename)))
    return result.getvalue()

def export_wind_preview(payload):
    kind=payload.get('kind')
    if kind not in ('terrain_factors','mean_profile'):raise ValueError('Unknown wind preview export')
    language=payload.get('language','zh-CN');locale=1 if language=='en' else 2 if language=='zh-TW' else 0
    def l(cn,en,tw=None):return (cn,en,tw or cn)[locale]
    request=payload.get('request')
    if not isinstance(request,dict):raise ValueError('A preview request is required')
    data=preview_terrain_factors(request) if kind=='terrain_factors' else preview_wind_parameters(request)
    points=data['points'];detail=request.get('wind_detail') or {};parameters=data['parameters']
    if kind=='terrain_factors':
        p=data.get('correction_profile')
        if p is None:raise ValueError('No terrain correction profile is available')
        headers=[l('距等效坡顶 (m)','Distance from equivalent crest (m)','距等效坡頂 (m)'),'X (m)','Y (m)',l('地面高程 (m)','Ground elevation (m)'),l('离地高度 (m)','Height above ground (m)','離地高度 (m)'),'MU','Kq','KI',l('分段编号','Segment ID','分段編號')]
        rows=[[s,p['x'][i],p['y'][i],p['ground'][i],p['height'],p['mu'][i],p['kq'][i],p['ki'][i],p['segments'][i]] for i,s in enumerate(p['station'])]
        sheets=[(l('修正剖面','Correction section'),headers,rows)]
        point_headers=[l('荷载点编号','Point ID','荷載點編號'),l('类型','Type','類型'),l('部件','Part'),'X (m)','Y (m)','Z (m)',l('地面高程 (m)','Ground elevation (m)'),l('实际离地高度 (m)','Actual clearance (m)','實際離地高度 (m)'),'MU','Kq','KI',l('有效','Valid')]
        point_rows=[[p['point_id'],p['type'],p['part'],p['x'],p['y'],p['z'],p['ground'],p['clearance'],p['mu'],p['kq'],p['ki'],p['valid']] for p in points]
        sheets.append((l('荷载点倍率','Point multipliers','荷載點倍率'),point_headers,point_rows))
        extra=[(l('剖面离地高度 (m)','Section clearance (m)','剖面離地高度 (m)'),p['height'])]
        basename='terrain_multipliers'
    else:
        p=data['profile'];headers=[l('离地高度 (m)','Height above ground (m)','離地高度 (m)'),l('绝对高程 (m)','Absolute elevation (m)','絕對高程 (m)'),l('未修正均值 (m/s)','Uncorrected mean (m/s)'),l('修正后均值 (m/s)','Corrected mean (m/s)','修正後均值 (m/s)'),'MU','Kq','KI',l('分段编号','Segment ID','分段編號')]
        rows=[[z,p['ground']+z,p['base'][i],p['corrected'][i],p['mu'][i],p['kq'][i],p['ki'][i],p['segments'][i]] for i,z in enumerate(p['heights'])]
        sheets=[(l('平均风剖面','Mean wind profile','平均風剖面'),headers,rows)]
        stats={v['point_id']:v for v in data['point_statistics']}
        headers=[l('荷载点编号','Point ID','荷載點編號'),l('部件','Part'),'X (m)','Y (m)','Z (m)',l('实际离地高度 (m)','Actual clearance (m)','實際離地高度 (m)'),l('平均风速 (m/s)','Mean wind speed (m/s)','平均風速 (m/s)'),'MU','Kq','KI','Iu',l('积分尺度 Lu (m)','Integral scale Lu (m)','積分尺度 Lu (m)'),l('有效','Valid')]
        rows=[[v['point_id'],v['part'],v['x'],v['y'],v['z'],v['clearance'],stats[v['point_id']]['mean'],v['mu'],v['kq'],v['ki'],stats[v['point_id']]['iu'],stats[v['point_id']]['lu'],v['valid']] for v in points]
        sheets.append((l('荷载点均值','Point means','荷載點均值'),headers,rows))
        extra=[(l('所选荷载点','Selected point','所選荷載點'),data['point_id']),('X (m)',p['x']),('Y (m)',p['y']),(l('地面高程 (m)','Ground elevation (m)'),p['ground'])]
        basename='mean_wind_profile'
    meta=[(l('风场类型','Wind case','風場類型'),data['case']),
          (l('地形规范','Terrain code','地形規範'),parameters.get('match_info',{}).get('standard',detail.get('terrain_code_model','none'))),
          (l('风向角 θ (deg)','Flow-to angle θ (deg)','風向角 θ (deg)'),parameters['theta_deg']),
          (l('地形轴角 β (deg)','Terrain-axis angle β (deg)','地形軸角 β (deg)'),detail.get('terrain_ridge_axis_deg')),
          ('H (m)',parameters['H']),('Lx (m)',parameters['Lx']),('Ly (m)',parameters['Ly']),('Lu (m)',parameters['Lu']),('Ld (m)',parameters['Ld']),
          (l('等效坡顶 X (m)','Equivalent crest X (m)','等效坡頂 X (m)'),parameters['crest'][0]),
          (l('等效坡顶 Y (m)','Equivalent crest Y (m)','等效坡頂 Y (m)'),parameters['crest'][1]),*extra]
    for key,name in [('u_ref',l('参考风速 (m/s)','Reference wind speed (m/s)','參考風速 (m/s)')),('z_ref',l('参考高度 (m)','Reference height (m)','參考高度 (m)')),('z0',l('粗糙长度 (m)','Roughness length (m)','粗糙長度 (m)')),('hk_iv_z','HK Iv,z')]:
        value=detail.get(key)
        if key=='hk_iv_z' and str(detail.get('terrain_code_model','')).lower()=='hk2019' and value in ('',None):value=.16
        if value not in ('',None):meta.append((name,value))
    if data.get('warnings'):meta.append((l('校验提示','Validation messages','校驗提示'),' / '.join(data['warnings'])))
    meta.append((l('分段编号说明','Segment ID meaning','分段編號說明'),l('不同编号之间存在规范范围切换，曲线不跨段连线。','Different IDs identify code-domain switches; do not connect across segments.','不同編號之間存在規範範圍切換，曲線不跨段連線。')))
    sheets.append((l('输入参数','Inputs','輸入參數'),[l('参数','Parameter','參數'),l('数值或说明','Value or description','數值或說明')],meta))
    return workbook_bytes(sheets),basename+'.xlsx'
