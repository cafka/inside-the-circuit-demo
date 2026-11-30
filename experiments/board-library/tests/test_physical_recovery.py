"""Deterministic geometric and dimensional regression tests; no inference."""
import json,sys,unittest,copy
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from physical_recovery.extract_dimensions import extract
from physical_recovery.pdf_adapter import table_from_pdf
from physical_recovery.registration import register,project,association
import numpy as np
import cv2

class Dimensions(unittest.TestCase):
    def test_supplied_tables(self):
        fixtures=json.loads((ROOT/'tests/fixtures/lab-integration/dimension-fixtures.json').read_text(encoding='utf-8'))
        for f in fixtures:
            with self.subTest(f['id']):
                if f['id'].startswith('reject_'):
                    with self.assertRaises(ValueError):extract(f['doc'],**f['query'])
                else:self.assertEqual(extract(f['doc'],**f['query'])['status'],'documented_candidate_not_geometry_validated')

    def test_synthetic_vector_pdf_and_reel_rejection(self):
        import fitz
        f=json.loads((ROOT/'tests/fixtures/lab-integration/dimension-fixtures.json').read_text(encoding='utf-8'))[0]
        metadata={**f['doc'],'page':1,'drawingMarker':'527AG'}
        def make(title):
            rows=metadata['rows'];d=fitz.open();p=d.new_page();p.insert_text((60,40),'527AG');p.insert_text((60,70),title)
            for i in range(len(rows)+1):p.draw_line((60,100+i*25),(460,100+i*25))
            for j in range(5):p.draw_line((60+j*100,100),(60+j*100,100+len(rows)*25))
            for i,row in enumerate(rows):
                for j,c in enumerate(row):p.insert_text((65+j*100,117+i*25),str(c))
            return d.tobytes()
        self.assertEqual(table_from_pdf(make('Package dimensions'),metadata,f['query'])['dimensions']['mountedHeight']['nominalMm'],.95)
        with self.assertRaises(ValueError):table_from_pdf(make('Tape and reel box dimensions'),metadata,f['query'])

class DimensionalContracts(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import importlib.util
        spec=importlib.util.spec_from_file_location('dimension_contract',ROOT/'physical-recovery.py')
        cls.engine=importlib.util.module_from_spec(spec);spec.loader.exec_module(cls.engine)
    def test_installed_height_subtracts_clearance_once(self):
        c={'index':0,'center':[0,0],'rotation':0}
        g={'bodies':[{'component':0,'basis':'source_closed_fabrication_outline','polygon':[[0,0],[4,0],[4,2],[0,2]]}]}
        e={'source':{'kind':'synthetic_test'},'dimensions':{'bodyLength':{'nominalMm':4},'bodyWidth':{'nominalMm':2},'mountedHeight':{'nominalMm':3},'standoff':{'nominalMm':.4}}}
        _,gap,height,audit=self.engine.dimensional_body(c,g,e)
        self.assertAlmostEqual(gap,.4);self.assertAlmostEqual(height,2.6);self.assertAlmostEqual(gap+height,3)
        del e['dimensions']['standoff']
        _,gap,height,audit=self.engine.dimensional_body(c,g,e)
        self.assertEqual(height,3);self.assertTrue(audit['fullInstalledEnvelope']);self.assertIsNone(audit['physicalMountingGapMm'])
        del e['dimensions']['mountedHeight'];e['dimensions']['bodyHeight']={'nominalMm':3}
        with self.assertRaisesRegex(ValueError,'mounting_gap_missing'):self.engine.dimensional_body(c,g,e)
    def test_explicit_ecad_header_needs_through_holes_and_regular_pitch(self):
        from physical_recovery.dimension_candidates import candidate
        c={'footprint':'generic','value':'4x1F-H8.0','side':'TOP','description':'Pin header','center':[7,9],'rotation':90}
        pads=[{'plated':True,'hole':1,'center':[i*2.54,0]} for i in range(4)]
        fp=[['fp_rect',['start',-1.27,-1.27],['end',8.89,1.27],['layer','F.SilkS']]]
        # A second material-boundary primitive supplies the full original envelope.
        fp.append(['fp_line',['start',-1.27,-1.27],['end',8.89,1.27],['layer','F.SilkS']])
        found,reason=candidate(c,pads,fp,[],'fixture')
        self.assertIsNone(reason);self.assertEqual(found[0]['heightMm'],8);self.assertIn('ECAD',found[0]['heightBasis'])
        pads[-1]['center'][1]=1
        self.assertEqual(candidate(c,pads,fp,[],'fixture')[1],'missing_or_ambiguous_dimension_evidence')
        pads[-1]['center'][1]=0
        for pad in pads:pad['plated']=False;pad['hole']=None
        self.assertEqual(candidate(c,pads,fp,[],'fixture')[1],'missing_or_ambiguous_dimension_evidence')


class Registration(unittest.TestCase):
    def test_supplied_asymmetric_second_board_and_rotation(self):
        contour=[(0,0),(58,0),(58,22),(49,31),(0,31)]
        geometry={'outlinePrimitives':[['gr_line',['start',*a],['end',*b]] for a,b in zip(contour,contour[1:]+contour[:1])]}
        holes=[[4,4],[51,5],[46,26],[7,25],[24,9]]
        pads=[{'center':p,'hole':2.8,'plated':False,'sourceShape':'circle'} for p in holes]
        image=np.zeros((390,680,3),np.uint8);T=np.array([[10.,0.],[0.,10.],[40.,40.]])
        cv2.fillPoly(image,[np.array(project(contour,T),np.int32)],(75,115,70))
        for xy in project(holes,T):cv2.circle(image,tuple(xy.astype(int)),14,(235,235,235),-1)
        A,_=register(image,geometry,pads)
        self.assertLess(np.max(np.linalg.norm(project(holes,A)-project(holes,T),axis=1)),4)
        rotated=cv2.rotate(image,cv2.ROTATE_180);B,_=register(rotated,geometry,pads)
        self.assertLess(np.max(np.linalg.norm(project(holes,B)-(np.array([679,389])-project(holes,T)),axis=1)),8)
        with self.assertRaises(ValueError):register(np.zeros_like(image),geometry,pads)

    def test_arbitrary_ids_do_not_change_associations_and_duplicates_all_abstain(self):
        g={'components':[{'index':0,'designator':'arbitrary','side':'TOP'}]}
        pads=[{'component':0,'center':[0,0],'size':[1,1]},{'component':0,'center':[2,2],'size':[1,1]}]
        photo={'verification':{'components':[{'id':v,'verification':{'accepted':True,'contour':[[-1,-1],[3,-1],[3,3],[-1,3]]}} for v in ['a','b']]}}
        A=np.array([[1,0],[0,1],[0,0]])
        a=association(g,pads,photo,A,{'arbitrary'})
        h=copy.deepcopy(g);h['components'][0]['designator']='renamed'
        b=association(h,pads,photo,A,{'renamed'})
        self.assertEqual([x['accepted'] for x in a],[x['accepted'] for x in b])
        self.assertFalse(any(x['accepted'] for x in a))
        self.assertEqual(association(g,pads,photo,A,set()),[])


class EnvelopeNormals(unittest.TestCase):
    def test_closed_body_normals_point_outward_in_XYZ_for_both_polygon_windings(self):
        import importlib.util
        from shapely.geometry import Polygon
        spec=importlib.util.spec_from_file_location('physical_recovery_entry',ROOT/'physical-recovery.py')
        module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        for points in ([[0,0],[2,0],[2,4],[0,4]],[[0,4],[2,4],[2,0],[0,0]]):
            doc={'bufferViews':[],'accessors':[],'meshes':[]};data=bytearray()
            module.add_body(doc,data,Polygon(points),1,3,0)
            def accessor(index):
                a=doc['accessors'][index];v=doc['bufferViews'][a['bufferView']]
                return np.frombuffer(data,dtype='<f4',count=a['count']*3,offset=v['byteOffset']).reshape(-1,3)
            attrs=doc['meshes'][0]['primitives'][0]['attributes']
            centres=accessor(attrs['POSITION']).reshape(-1,3,3).mean(axis=1)
            normals=accessor(attrs['NORMAL'])[::3]
            self.assertTrue(np.all(np.sum((centres-np.array([.001,.002,.002]))*normals,axis=1)>0))

if __name__=='__main__':unittest.main()
