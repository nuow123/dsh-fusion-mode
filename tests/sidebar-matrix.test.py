"""Synthetic reporting tests only: no executable is launched, no browser profile is read."""
import importlib.util, unittest
from pathlib import Path
spec=importlib.util.spec_from_file_location('matrix',Path(__file__).with_name('sidebar-matrix.py'))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class Reporting(unittest.TestCase):
 def case(self,rc=0,**overrides):
  r=dict(version='v',identity='n',success=True,phase='ui',browserVersion=m.PRODUCT,checks=[str(i) for i in range(34)],assertions=34)
  r.update(overrides);return m.classify(r,rc,'v','n')
 def test_complete(self):self.assertEqual(self.case(),'pass')
 def test_missing_evidence(self):self.assertEqual(m.classify(None,1,'v','n'),'harness-error')
 def test_prepage_zeros_are_not_product_results(self):
  for phase in ('browser-startup','endpoint'):
   with self.subTest(phase=phase):self.assertEqual(self.case(1,success=False,phase=phase,assertions=0,checks=[]),'browser-startup')
 def test_target_failure_at_zero_is_still_functional(self):self.assertEqual(self.case(1,success=False,assertions=0,checks=[]),'ui-failure')
 def test_partial_case_does_not_pass(self):self.assertEqual(self.case(1,success=False,checks=['first'],assertions=1),'ui-failure')
 def test_wrong_renderer(self):self.assertEqual(self.case(browserVersion='Edg/other'),'invalid-evidence')
 def test_wrong_identity(self):self.assertEqual(self.case(identity='other'),'invalid-evidence')
 def test_wrong_host(self):self.assertEqual(self.case(version='other'),'invalid-evidence')
 def test_missing_or_duplicate_assertions(self):
  self.assertEqual(self.case(checks=['a'],assertions=1),'invalid-evidence')
  self.assertEqual(self.case(checks=['a']*34,assertions=34),'invalid-evidence')
if __name__=='__main__':unittest.main()
