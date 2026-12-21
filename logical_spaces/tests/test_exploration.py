"""Exploration integration, persistence, deduplication and failed-build accounting."""
from argparse import Namespace
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from delm_world.exploration import Exploration


class OnlineExpansion(unittest.TestCase):
    def args(self,root,resume=None):
        return Namespace(output=Path(root),resume_world=resume,base_world=None,region_size=192,prefetch_distance=48,
            model='test-fixture',workers=3,effort='high',demo=True,timeout=30,repair_rounds=1,sandbox='workspace-write',codex_bin=None)

    def frontier(self,state,cell=(0,0)):
        g=state.manifest['growth'];x,z=g['origin'];size=g['regionSize']
        return {'travelers':[{'id':'traveler-1','position':[x+(cell[0]-.5)*size+2,0,z+cell[1]*size]}]}

    def wait(self,state,revision):
        with state.condition:
            self.assertTrue(state.condition.wait_for(lambda:state.manifest['growth']['revision']>=revision or bool(state.failures),timeout=25))
            self.assertFalse(state.failures,state.failures)

    def test_two_regions_are_added_without_rewriting_old_modules_and_resume_without_rebuilding(self):
        with tempfile.TemporaryDirectory() as temporary:
            state=Exploration(self.args(temporary),'Test continuous town')
            try:
                originals={name:(state.artifact/name).read_bytes() for name in state.manifest['modules']}
                state.visit(self.frontier(state));self.wait(state,1)
                for name,value in originals.items():self.assertEqual((state.artifact/name).read_bytes(),value)
                state.visit(self.frontier(state))
                with state.condition:self.assertFalse(state.pending)
                state.visit(self.frontier(state,(-1,0)));self.wait(state,2)
                self.assertEqual(state.manifest['growth']['loadedCells'],[[0,0],[-1,0],[-2,0]])
                folder=state.folder;modules=list(state.manifest['modules'])
            finally:state.close()
            resumed=Exploration(self.args(temporary,folder),'Unused new theme')
            try:
                self.assertEqual(resumed.manifest['modules'],modules)
                self.assertEqual(resumed.manifest['growth']['revision'],2)
                self.assertEqual(resumed.theme,'Test continuous town')
                self.assertFalse(resumed.pending);self.assertIsNone(resumed.child)
            finally:resumed.close()

    def test_failed_region_is_not_published_or_automatically_retried(self):
        with tempfile.TemporaryDirectory() as temporary:
            state=Exploration(self.args(temporary),'Test failure')
            try:
                original=state.artifact
                with patch.object(state,'_build',side_effect=RuntimeError('Observed build failure')) as build:
                    state.visit(self.frontier(state))
                    with state.condition:
                        self.assertTrue(state.condition.wait_for(lambda:bool(state.failures) and state.active is None,timeout=5))
                    state.visit(self.frontier(state))
                    self.assertEqual(build.call_count,1)
                    self.assertEqual(state.artifact,original);self.assertEqual(state.manifest['growth']['revision'],0)
                request=self.frontier(state);request['retry']=True;state.visit(request);self.wait(state,1)
            finally:state.close()

    def test_pausing_and_invalid_positions_do_not_schedule_model_work(self):
        with tempfile.TemporaryDirectory() as temporary:
            state=Exploration(self.args(temporary),'Test controls')
            try:
                request=self.frontier(state);request['enabled']=False;state.visit(request)
                self.assertFalse(state.pending);self.assertIsNone(state.child)
                with self.assertRaisesRegex(ValueError,'already active'):
                    Exploration(self.args(temporary,state.folder),'Must not fork an active world')
                for position in [[float('nan'),0,0],[0,0],[True,0,0],['a',0,0]]:
                    with self.assertRaises(ValueError):state.visit({'travelers':[{'position':position}]})
                self.assertIsNone(state.child)
            finally:state.close()
