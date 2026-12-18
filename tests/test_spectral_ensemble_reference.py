import copy
import json
import tempfile
import unittest
from pathlib import Path
import numpy as np
from webui.backend.portable import numerical_contracts as core, seismic_matlab as seismic, wind


class SpectralEnsembleTests(unittest.TestCase):
    def test_cross_psd_phase_coherency_and_peak_distribution(self):
        size=4096; fs=40.; df=fs/size
        frequencies=np.fft.rfftfreq(size,1/fs)
        active=(frequencies>=.2)&(frequencies<=10)
        factors=np.zeros((2,2,len(frequencies)),complex)
        gamma=.6*np.exp(2j*np.pi*frequencies*.125)
        for k in np.flatnonzero(active):
            target=np.array([[2,gamma[k]*np.sqrt(6)],[gamma[k].conjugate()*np.sqrt(6),3]])
            factors[:,:,k]=core.hermitian_factor(target)
        estimates=[]; peaks=[]
        for seed in range(128):
            phases=np.random.default_rng(seed).random((2,len(frequencies)))
            values=core.synthesize_factors(factors,phases,df,size,np.ones(size),size)
            if seed==0:
                np.testing.assert_array_equal(values,core.synthesize_factors(factors,phases,df,size,np.ones(size),size))
            transformed=np.fft.rfft(values,axis=1)
            estimates.append(transformed[:,None,:]*transformed[None,:,:].conj()*2/(fs*size))
            peaks.append(np.max(np.abs(values),axis=1))
        estimate=np.mean(estimates,axis=0)
        self.assertAlmostEqual(estimate[0,0,active].real.mean(),2,delta=.03)
        self.assertAlmostEqual(estimate[1,1,active].real.mean(),3,delta=.045)
        # Remove the known analytical passage phase before band averaging.
        cross=np.mean(estimate[0,1,active]*np.exp(-2j*np.pi*frequencies[active]*.125))
        self.assertAlmostEqual(cross.real,.6*np.sqrt(6),delta=.04)
        self.assertLess(abs(cross.imag),.02)
        self.assertLess(abs(np.angle(cross)),.02)
        coherency=abs(cross)/np.sqrt(estimate[0,0,active].real.mean()*estimate[1,1,active].real.mean())
        self.assertAlmostEqual(coherency,.6,delta=.02)
        peaks=np.asarray(peaks)
        self.assertTrue(np.all(np.isfinite(peaks)))
        self.assertGreater(peaks[:,0].std(),0)
        self.assertAlmostEqual(np.median(peaks[:,1])/np.median(peaks[:,0]),np.sqrt(1.5),delta=.08)

    def test_incident_angle_near_endpoints_and_identical_media_are_finite(self):
        layer=dict(G=3000,W=23,h=100,nu=.33,damping=.05)
        frequencies=np.linspace(0,15,301)
        for contrast in (1,1.000001,1.1):
            site=dict(layers=[dict(layer,G=3000*contrast),dict(layer)])
            for angle in (.001,1,30,45,60,89,89.999):
                sh=seismic._transfer_sh(site,frequencies,angle)
                horizontal,vertical=seismic._transfer_psv(site,frequencies,angle,2/3)
                self.assertTrue(np.all(np.isfinite(sh)))
                self.assertTrue(np.all(np.isfinite(horizontal)))
                self.assertTrue(np.all(np.isfinite(vertical)))
        # Independent uniform-medium SH solution, same boundary incident convention.
        angle=45;cs=np.sqrt(layer['G']*9.81*1000/layer['W'])
        vertical_wave_number=2*np.pi*frequencies*np.sin(np.radians(angle))/(cs*np.sqrt(1+2j*layer['damping']))
        expected=np.exp(-1j*vertical_wave_number*layer['h'])
        np.testing.assert_allclose(seismic._transfer_sh(dict(layers=[dict(layer),dict(layer)]),frequencies,angle),expected,rtol=1e-10,atol=1e-10)

    def test_actual_random_wind_force_oversampling_convergence(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp)
            template=root/'template';template.mkdir()
            files={
                'tower_parametric_nodes.csv':'NodeID,X,Y,Z\n1,0,0,0\n2,0,0,10\n',
                'tower_parametric_elems.csv':'ElemID,Ni,Nj,PartName,MatTag,SecTag,OriX,OriY,OriZ\n1,1,2,body,STEEL,BEAM,0,1,0\n',
                'matlib_tls.csv':'Name,Density,E,Nu\nSTEEL,7850,210000000000,0.3\n',
                'seclib_tls.csv':'Name,Type,MatName,Area,I11,I12,I22,J,b,d,t\nBEAM,GENERAL,STEEL,0.01,0.00001,0,0.00002,0.00000001,0.1,0.1,0.01\n'}
            for name,text in files.items():(template/name).write_text(text)
            case=root/'case.json'
            case.write_text(json.dumps(dict(project_name='ensemble',model_name='ensemble',output_dir=str(root),
                templates={'beam':dict(static_dir=str(template),base_points_local=[[0,0,0]],tower_wind_z_levels_local=[0,5,10])},
                slot_groups={'empty':dict(conductor=[],ground=[])},
                chain_points=[dict(name='T1',kind='tower',x=0,y=0,z=0,template='beam',slot_group='empty')],
                span_defaults={'conductor':dict(enabled=False),'ground':dict(enabled=False)},
                tower_base_bc=dict(u1=1,u2=1,u3=1,ur1=1,ur2=1,ur3=1),terminal_bc={},u_ref=18,wind_dir_deg=0)))
            records=[]
            for factor in (2,4,8):
                result=wind.generate_wind_load(case,root/('factor_%d'%factor),dict(wind_detail=dict(schema_version=2,
                    coherence_type='davenport_physical_3d',theta_deg=0,tsim=10,dt=.05,fmax=8,seed=921,oversample_factor=factor)))
                records.append(result['forces'])
            reference=records[2]
            mask=slice(20,-20)
            norm=np.linalg.norm(reference[mask])
            error2=np.linalg.norm((records[0]-reference)[mask])/norm
            error4=np.linalg.norm((records[1]-reference)[mask])/norm
            self.assertLess(error4,.02)
            self.assertLess(error4,error2)


if __name__=='__main__':unittest.main()
