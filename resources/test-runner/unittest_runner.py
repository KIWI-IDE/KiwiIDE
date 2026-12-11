"""Kiwi's unittest adapter. Only invoked by an explicit test run."""
import importlib.util
import inspect
import json
import os
import sys
import time
import traceback
import unittest

root, report_path, selection_json = sys.argv[1:4]
selection = json.loads(selection_json)
sys.path.insert(0, root)
cases = []

class Result(unittest.TextTestResult):
    def startTest(self, test):
        self.started = time.monotonic()
        super().startTest(test)

    def record(self, test, status, details=""):
        try:
            file = sys.modules[test.__class__.__module__].__file__
        except (KeyError, AttributeError):
            file = ""
        cases.append(dict(name=str(test), className=test.__class__.__module__,
                          testName=test._testMethodName, classType=test.__class__.__name__,
                          file=file, status=status, details=details,
                          time=time.monotonic() - getattr(self, 'started', time.monotonic())))
        try:
            cases[-1]['line'] = inspect.getsourcelines(getattr(test.__class__, test._testMethodName))[1]
        except (OSError, TypeError, AttributeError):
            pass

    def addSuccess(self, test):
        super().addSuccess(test)
        self.record(test, "passed")

    def addFailure(self, test, err):
        super().addFailure(test, err)
        self.record(test, "failed", self._exc_info_to_string(err, test))

    def addError(self, test, err):
        super().addError(test, err)
        self.record(test, "failed", self._exc_info_to_string(err, test))

    def addSkip(self, test, reason):
        super().addSkip(test, reason)
        self.record(test, "skipped", reason)

    def addExpectedFailure(self, test, err):
        super().addExpectedFailure(test, err)
        self.record(test, "skipped", self._exc_info_to_string(err, test))

    def addUnexpectedSuccess(self, test):
        super().addUnexpectedSuccess(test)
        self.record(test, "failed", "Unexpected success")

    def addSubTest(self, test, subtest, err):
        super().addSubTest(test, subtest, err)
        if err is not None:
            self.record(test, "failed", self._exc_info_to_string(err, test))

try:
    loader = unittest.TestLoader()
    if selection.get('file'):
        file = os.path.join(root, selection['file'])
        module_name = os.path.splitext(os.path.relpath(file, root))[0].replace(os.sep, '.')
        spec = importlib.util.spec_from_file_location(module_name, file)
        module = importlib.util.module_from_spec(spec)
        sys.modules[module_name] = module
        spec.loader.exec_module(module)
        name = '.'.join(filter(None, [selection.get('classType'), selection.get('name')]))
        suite = loader.loadTestsFromName(name, module) if name else loader.loadTestsFromModule(module)
    else:
        start = os.path.join(root, 'tests') if os.path.isdir(os.path.join(root, 'tests')) else root
        suite = loader.discover(start)
    result = unittest.TextTestRunner(verbosity=2, resultclass=Result).run(suite)
    success = result.wasSuccessful() and result.testsRun > 0
except BaseException:
    cases.append(dict(name='Test discovery', className='unittest', status='failed', time=0, details=traceback.format_exc()))
    success = False
finally:
    with open(report_path, 'w', encoding='utf-8') as report:
        json.dump(cases, report)
sys.exit(0 if success else 1)
