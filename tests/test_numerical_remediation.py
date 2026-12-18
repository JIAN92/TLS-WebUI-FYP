import importlib.util
import math
import unittest
from pathlib import Path
import numpy as np
from scipy import integrate, signal
from webui.backend.portable import numerical_contracts as n
from webui.backend.utils import contracts as c

class NumericalReferenceTests(unittest.TestCase):
    def test_foh_against_independent_lsim(self):
        dt=.01;time=np.arange(1601)*dt
        acceleration=np.sin(2*np.pi*.8*time)*np.exp(-.2*time)+.3*np.sin(2*np.pi*7*time)
        for frequency in [.1953125,.48828125,.9765625,8,35]:
            for damping in [.005,.05,.2]:
                wn=2*np.pi*frequency
                a=np.array([[0,1],[-wn**2,-2*damping*wn]])
                _, absolute, state=signal.lsim((a,[[0],[-1]],[[-wn**2,-2*damping*wn]],[[0]]),acceleration,time)
                expected=np.max(np.abs(absolute))
                # This independent reference covers only the original record;
                # complete-spectrum free-tail accuracy has separate regressions.
                self.assertAlmostEqual(n.response_spectrum(acceleration,dt,[frequency],damping,include_free_response=False)[0,0],expected,delta=1e-9*max(expected,1))
                self.assertAlmostEqual(n.response_spectrum(acceleration,dt,[frequency],damping,"pseudo_acceleration",include_free_response=False)[0,0],wn**2*np.max(np.abs(state[:,0])),delta=1e-9)

    def test_no_circular_wraparound(self):
        early=np.zeros(101);late=np.zeros(202)
        early[-2:]=1;late[99:101]=1
        # Identical input before t=1 s must produce identical causal response up to that time.
        self.assertAlmostEqual(n.response_spectrum(early,.01,[1],.05)[0,0], n.response_spectrum(late[:101],.01,[1],.05)[0,0])

    def test_baseline_quadrature_closure(self):
        time=np.arange(1001)*.01; raw=.2+np.sin(time)
        for mode in n.BASELINE_MODES:
            a,v,d=n.correct_baseline(raw,.01,mode,target_displacement=.4)
            np.testing.assert_allclose(v,integrate.cumulative_trapezoid(a,time,initial=0),atol=1e-12)
            np.testing.assert_allclose(d,integrate.cumulative_trapezoid(v,time,initial=0),atol=1e-12)
            if mode!='none':self.assertAlmostEqual(v[-1],0,delta=1e-12)
            if mode=='zero_final_velocity_and_target_displacement':self.assertAlmostEqual(d[-1],.4,delta=1e-12)
            if mode=='preserve_permanent_displacement':self.assertAlmostEqual(d[-1],n.integrate_motion(raw,.01)[1][-1],delta=1e-12)

    def test_parseval_and_low_rank(self):
        size=1024;df=.1;factors=np.zeros((2,2,size//2+1),complex)
        root=n.hermitian_factor(np.ones((2,2))*3)
        np.testing.assert_allclose(root@root.conj().T,np.ones((2,2))*3,atol=1e-14)
        factors[:,:,1:100]=root[:,:,None]
        estimates=[]
        for seed in range(20):
            phases=np.random.default_rng(seed).random((2,size//2+1))
            x=n.synthesize_factors(factors,phases,df,size,np.ones(size),size)
            np.testing.assert_allclose(x[0],x[1],atol=1e-13)
            estimates.append(x[0].var())
        self.assertAlmostEqual(np.mean(estimates),3*99*df,delta=1e-11)
        with self.assertRaises(ValueError):n.hermitian_factor([[1,2],[2,1]])

    def test_fragment_force_and_moment_conservation(self):
        a=np.array([0,0,0.]);b=np.array([4,3,10.]);force=np.array([2,-3,5.])
        for cut in [0,5-1e-8,5,5+1e-8,10]:
            fragments=[n.clip_member(a,b,lo,hi,last=i==1) for i,(lo,hi) in enumerate([(0,cut),(cut,10)])]
            fragments=[item for item in fragments if item]
            self.assertAlmostEqual(sum(item['fragment_length'] for item in fragments),np.linalg.norm(b-a))
            for item in fragments:
                f1,f2=(weight*force for weight in item['node_weights'])
                np.testing.assert_allclose(f1+f2,force)
                np.testing.assert_allclose(np.cross(a,f1)+np.cross(b,f2),np.cross(item['fragment_centroid'],force),atol=1e-12)
        self.assertIsNone(n.clip_member([0,0,5],[1,0,5],0,5))
        self.assertIsNotNone(n.clip_member([0,0,5],[1,0,5],5,10,last=True))

    def test_normal_drag_and_antialias(self):
        geometry={'area':2,'tangent':[1,0,0]};params={'rho':1.2,'Cd':1.1}
        np.testing.assert_allclose(n.aerodynamic_force([20,0,0],geometry,'cable_normal_drag',params),0)
        np.testing.assert_allclose(n.aerodynamic_force([0,20,0],geometry,'cable_normal_drag',params),[0,528,0])
        t=np.arange(0,20+.0125/2,.0125);u=20+2*np.cos(2*np.pi*8*t)
        f=n.decimate_force(u*u,4);time=np.arange(len(f))*.05
        # Interior 4 Hz least-squares amplitude must not contain aliased 16 Hz force.
        interior=(time>2)&(time<18)
        fit=np.linalg.lstsq(np.column_stack([np.ones(interior.sum()),np.cos(2*np.pi*4*time[interior]),np.sin(2*np.pi*4*time[interior]),np.cos(2*np.pi*8*time[interior]),np.sin(2*np.pi*8*time[interior])]),f[interior],rcond=None)[0]
        self.assertLess(np.linalg.norm(fit[1:3]),.01)

    def test_window_variance(self):
        w=np.array([1,.5]);sigma=np.array([2,2.])
        target=np.sum(w*sigma**2);raw=np.sum(w*w*sigma**2)
        correction=n.overlap_variance_correction(w.sum(),target,raw)
        self.assertAlmostEqual(correction**2*raw/w.sum()**2,4)

    def test_configuration_contract(self):
        for angle in [0,90,180,270]:
            self.assertEqual(c.canonical_wind_angle(angle),angle)
            self.assertEqual(c.canonical_wind_angle(angle+90,'legacy_typhoon_sin_minus_cos'),angle)
        self.assertEqual(len(c.time_axis(5,.05)),101)
        with self.assertRaises(ValueError):c.time_axis(5,.03)
        for edition in ['FYP','V3']:
            raw={'coherence_type':'ma2020_davenport','theta_deg':90,'dt':.05,'tsim':5}
            normalized=c.normalize_wind_detail(raw,edition=edition)
            self.assertEqual(normalized,c.normalize_wind_detail(normalized,edition=edition))
            self.assertEqual(normalized['coherence_type'],'davenport_physical_3d')
        with self.assertRaises(ValueError):c.coherence_model('not_a_model')

if __name__=='__main__':unittest.main()
