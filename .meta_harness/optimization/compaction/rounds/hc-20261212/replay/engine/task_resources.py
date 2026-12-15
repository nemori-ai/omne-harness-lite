"""Candidate-side quotas on an independently authorized pending task.
The service authenticates the task. This wrapper can only narrow the permitted reads."""
from copy import deepcopy
from extension import valid_measurement

class Pending:
    def __init__(self,history,local,*,preview=None,read_entries=None):
        self._history=history
        self._local=local
        self._preview=preview
        self._read=read_entries
        self.reads=0
        self.previews=0
        self.goal=None
        self.stopped=None
        self.visible=frozenset()

    def reject(self,reason):
        self.stopped=self.stopped or reason
        return {'ok':False}

    def preview(self,plan):
        if self.stopped or not callable(self._preview) or self.previews>=3:
            return self.reject('preview-unavailable')
        if type(plan) is not dict or set(plan)!={'kind','summary','retained'} or plan['kind']!='planned':
            return self.reject('malformed-plan')
        idx=plan['retained']
        if (not isinstance(plan['summary'],str) or not isinstance(idx,list) or
            not all(type(i)is int and 0<=i<len(self._history) for i in idx) or idx!=sorted(set(idx))):
            return self.reject('malformed-view')
        self.previews+=1
        measurement=self._preview(deepcopy(plan))
        if not valid_measurement(measurement) or (self.goal is not None and measurement['goal']!=self.goal):
            return self.reject('measurement-unknown')
        self.goal=measurement['goal']
        return {k:measurement[k] for k in ('ok','historyAmount','historyTokens','totalAmount','totalTokens','goal','fits')}

    def read(self,indices):
        if self.stopped or self.goal is None or not callable(self._read) or self.reads:
            return self.reject('read-unavailable')
        if (not isinstance(indices,list) or not 1<=len(indices)<=16 or
            not all(type(i)is int and 0<=i<len(self._history) for i in indices) or indices!=sorted(set(indices))):
            return self.reject('invalid-indices')
        self.reads+=1
        value=self._read(indices.copy())
        if not isinstance(value,dict) or value.get('ok') is not True:
            return self.reject('read-failed')
        entries=value.get('entries')
        if not isinstance(entries,list) or len(entries)!=len(indices):
            return self.reject('incomplete-source')
        safe=[]
        for i,row in zip(indices,entries):
            if (not isinstance(row,dict) or type(row.get('index'))is not int or row['index']!=i or
                type(row.get('local'))is not int or row['local']!=self._local[i] or row.get('message')!=self._history[i]):
                return self.reject('mismatched-source')
            safe.append(dict(index=i,message=deepcopy(self._history[i]),local=self._local[i]))
        self.visible=frozenset(indices)
        return dict(ok=True,entries=safe)
