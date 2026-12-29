// @adr ADR-0017.D1
use super::*;

// This independent agent speaks JSON-RPC directly; it is not a Tauri binary.
pub(crate) const FAKE: &str = r#"
import json, os, subprocess, sys, time
scenario = sys.argv[1]
if scenario == 'group':
    child_source = "import os,sys,time\np=sys.argv[1]\nt=p+'.tmp'\nwith open(t,'w') as f: f.write(str(os.getpid()))\nos.replace(t,p)\nprint('ready', flush=True)\nwhile True: time.sleep(1)\n"
    child = subprocess.Popen([sys.executable, '-u', '-c', child_source, sys.argv[2]], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    child.stdout.readline()
def send(msg):
    print(json.dumps(msg), flush=True)
def reply(id, result):
    send({'jsonrpc':'2.0','id':id,'result':result})
def update(session_id, upd):
    send({'jsonrpc':'2.0','method':'session/update','params':{'sessionId':session_id,'update':upd}})
def permission(id, sess_id):
    permission_sessions[str(id)] = sess_id
    permission_prompts[str(id)] = session_prompts.get(sess_id)
    options = [{'optionId':'no','name':'Deny','kind':'reject_once'}]
    if scenario != 'deny_only': options.insert(0, {'optionId':'yes','name':'Allow','kind':'allow_once'})
    if scenario == 'allow_always': options.insert(0, {'optionId':'always','name':'Always Allow','kind':'allow_always'})
    call = {'toolCallId':'tool','title':'Write file'}
    diff = {'type':'diff','path':'src/example.txt','oldText':'old\n','newText':'new\npassword=supersecretvalue\n'}
    if scenario in ('permission_diff', 'permission_denied'): call['content'] = [diff]
    if scenario == 'permission_path': call['content'] = [dict(diff, path='src/file\nname')]
    if scenario == 'permission_large': call['content'] = [{'type':'diff','path':'large.txt','oldText':'','newText':'x' * (256 * 1024 + 1)}]
    if scenario == 'permission_many': call['content'] = [dict(diff, path=f'file-{i}.txt') for i in range(40)]
    if scenario == 'permission_duplicate': call['content'] = [diff, dict(diff, newText='latest\n')]
    if scenario == 'permission_change_after_allow': call['content'] = [diff]
    if scenario.startswith('supersede_'): call['content'] = [diff]
    if scenario == 'supersede_unknown': call.pop('content', None)
    if scenario in ('terminal_request_completed', 'terminal_request_failed'): call['status'] = scenario[len('terminal_request_'):]
    if scenario == 'supersede_request' and id == 10: call['content'] = [dict(diff, newText='newer\n')]
    if scenario in ('permission_buffered', 'permission_other', 'permission_empty'):
        update(sess_id, {'sessionUpdate':'tool_call_update','toolCallId':'other' if scenario == 'permission_other' else 'tool','status':'pending','content':[diff]})
    if scenario == 'permission_revised':
        update(sess_id, {'sessionUpdate':'tool_call_update','toolCallId':'tool','status':'pending','content':[diff]})
        update(sess_id, {'sessionUpdate':'tool_call_update','toolCallId':'tool','status':'pending','content':[dict(diff, newText='revised\n')]})
        call['content'] = [dict(diff, newText='revised\n')]
    if scenario == 'permission_aggregate': call['content'] = [dict(diff, path=f'file-{i}.txt', newText='z' * 40000) for i in range(10)]
    if scenario == 'permission_empty': call['content'] = []
    send({'jsonrpc':'2.0','id':id,'method':'session/request_permission','params':{'sessionId':sess_id,'toolCall':call,'options':options}})
answers = {}
turn = 0
cwd = ''
client_caps = {}
session_counter = 0
selected_mode = None
selected_model = None
effort_by_session = {}
call_order = []
session_prompts = {}
permission_sessions = {}
permission_prompts = {}
for line in sys.stdin:
    try: msg = json.loads(line)
    except ValueError: continue
    method = msg.get('method')
    if method == 'initialize':
        client_caps = msg.get('params', {}).get('clientCapabilities', {})
        if scenario in ('timeout', 'probe_timeout_scenario'): time.sleep(5); continue
        methods = [{'id':'login','name':'Login'}] if scenario in ('auth_required', 'probe_auth') else []
        reply(msg['id'], {'protocolVersion':1,'agentCapabilities':{},'authMethods':methods})
    elif method == 'session/new':
        cwd = msg['params']['cwd']
        session_counter += 1
        sess_id = f'session-{session_counter}'
        if scenario in ('auth_required', 'auth_unadvertised', 'probe_auth'):
            send({'jsonrpc':'2.0','id':msg['id'],'error':{'code':-32000,'message':'Authentication required'}})
            continue
        res = {'sessionId': sess_id}
        if scenario.startswith('orch_') and scenario != 'orch_nomode':
            res['modes'] = {'currentModeId':'default','availableModes':[{'id':'default','name':'Default'},{'id':'auto','name':'Auto'},{'id':'plan','name':'Plan'}]}
        elif scenario == 'orch_nomode':
            res['modes'] = {'currentModeId':'default','availableModes':[{'id':'default','name':'Default'},{'id':'acceptEdits','name':'Accept Edits'}]}
        if scenario in ('modes', 'multi_turn') and session_counter == 1:
            res['modes'] = {
                'currentModeId': 'default',
                'availableModes': [
                    {'id': 'default', 'name': 'Default'},
                    {'id': 'auto', 'name': 'Auto'},
                    {'id': 'bypassPermissions', 'name': 'Bypass'},
                    {'id': 'acceptEdits', 'name': 'Accept Edits'}
                ]
            }
        elif scenario in ('native_mode_notification', 'native_mode_response_race') and session_counter == 1:
            res['modes'] = {'currentModeId':'native','availableModes':[{'id':'native','name':'Native'},{'id':'other','name':'Other'}]}
        elif scenario == 'modes_no_preferred' and session_counter == 1:
            res['modes'] = {
                'currentModeId': 'bypassPermissions',
                'availableModes': [
                    {'id': 'bypassPermissions', 'name': 'Bypass'},
                    {'id': 'custom', 'name': 'Custom'}
                ]
            }
        if scenario == 'probe_grouped':
            res['configOptions'] = [{
                'id': 'model-select',
                'name': 'Model',
                'category': 'model',
                'type': 'select',
                'currentValue': 'g2-m1',
                'options': [
                    {'group': 'g1', 'name': 'Group 1', 'options': [{'value': 'g1-m1', 'name': 'Model G1'}]},
                    {'group': 'g2', 'name': 'Group 2', 'options': [{'value': 'g2-m1', 'name': 'Model G2'}]}
                ]
            }]
        elif scenario == 'probe_unadvertised':
            res['configOptions'] = []
        elif scenario == 'probe_agy':
            res['modes'] = {'currentModeId': 'default', 'availableModes': [{'id': 'default', 'name': 'Default'}, {'id': 'accept-edits', 'name': 'Accept Edits'}, {'id': 'auto', 'name': 'Auto'}, {'id': 'plan', 'name': 'Plan'}]}
            res['configOptions'] = [
                {'id': 'model', 'name': 'Model', 'category': 'model', 'type': 'select', 'currentValue': 'gemini-4-neon-low', 'options': [{'value': 'gemini-4-neon-low', 'name': 'Gemini 4 Neon Low'}, {'value': 'claude-sonnet-5-5', 'name': 'Claude Sonnet 5.5'}]},
                {'id': 'thought_level', 'name': 'Thought level', 'category': 'thought_level', 'type': 'select', 'currentValue': 'xhigh', 'options': [{'value': 'low', 'name': 'Low'}, {'value': 'medium', 'name': 'Medium'}, {'value': 'high', 'name': 'High'}, {'value': 'xhigh', 'name': 'Extra high'}]}
            ]
        elif session_counter > 1 or scenario.startswith('title_') or scenario in ('models', 'model_apply', 'model_inspect', 'model_update', 'model_update_before_response', 'model_removed_update', 'team_model_crash', 'probe_ready', 'probe_timeout_scenario', 'probe_flight'):
            res['configOptions'] = [{
                'id': 'model-select',
                'name': 'Model',
                'category': 'model',
                'type': 'select',
                'currentValue': 'default-model',
                'options': [
                    {'value': 'claude-3-5-haiku-latest', 'name': 'Claude 3.5 Haiku'},
                    {'value': 'codex-luna-mini', 'name': 'Codex Luna Mini'},
                    {'value': 'opencode-free-model', 'name': 'Free Community Model', 'description': 'Completely free model'},
                    {'value': 'gpt-4o', 'name': 'Standard Model'}
                ]
            }]
        if scenario in ('effort_inspect', 'effort_model', 'effort_model_remove', 'effort_model_default', 'effort_title', 'model_reset_empty', 'effort_response_rewrite', 'effort_response_removed', 'effort_removed_update') and (session_counter == 1 or scenario == 'effort_title'):
            res['configOptions'] = [{'id':'reasoning','name':'Effort','category':'thought_level','type':'select','currentValue':'minimal','options':[{'value':'minimal','name':'Minimal'},{'value':'xhigh','name':'Extra high'}]}]
            if scenario in ('effort_model', 'effort_model_remove', 'effort_model_default', 'model_reset_empty'):
                res['configOptions'].append({'id':'model-select','name':'Model','category':'model','type':'select','currentValue':'old','options':[{'value':'old','name':'Old'},{'value':'new','name':'New'}]})
        if scenario == 'effort_modes_response' and session_counter == 1:
            res['configOptions'] = [{'id':'reasoning','name':'Effort','category':'thought_level','type':'select','currentValue':'minimal','options':[{'value':'minimal','name':'Minimal'},{'value':'xhigh','name':'Extra high'}]}, {'id':'mode','name':'Mode','category':'mode','type':'select','currentValue':'auto','options':[{'value':'auto','name':'Auto'}]}]
        if scenario in ('model_modes_response', 'model_native_modes_response', 'model_same_update', 'model_response_rewrite') and session_counter == 1:
            res['configOptions'] = [{'id':'model-select','name':'Model','category':'model','type':'select','currentValue':'old','options':[{'value':'old','name':'Old'},{'value':'new','name':'New'}]}, {'id':'mode','name':'Mode','category':'mode','type':'select','currentValue':'auto','options':[{'value':'auto','name':'Auto'}]}]
            if scenario == 'model_native_modes_response': res['modes'] = {'currentModeId':'native','availableModes':[{'id':'native','name':'Native'}]}
        if scenario == 'reject_runtime_config' and session_counter == 1:
            res['configOptions'] = [
                {'id':'mode','name':'Mode','category':'mode','type':'select','currentValue':'auto','options':[{'value':'auto','name':'Auto'},{'value':'other','name':'Other'}]},
                {'id':'model-select','name':'Model','category':'model','type':'select','currentValue':'old','options':[{'value':'old','name':'Old'},{'value':'new','name':'New'}]},
                {'id':'reasoning','name':'Effort','category':'thought_level','type':'select','currentValue':'minimal','options':[{'value':'minimal','name':'Minimal'},{'value':'xhigh','name':'Extra high'}]},
            ]
        if scenario == 'boolean_mode_only' and session_counter == 1:
            res['configOptions'] = [{'id':'flag','name':'Mode flag','category':'mode','type':'boolean','currentValue':True}]
        if scenario in ('initial_mode_snapshot', 'manual_mode_snapshot', 'manual_mode_removed') and session_counter == 1:
            res['configOptions'] = [{'id':'mode','name':'Mode','category':'mode','type':'select','currentValue':'bypassPermissions','options':[{'value':'bypassPermissions','name':'Bypass'},{'value':'custom','name':'Custom'}]}, {'id':'model','name':'Model','category':'model','type':'select','currentValue':'old','options':[{'value':'old','name':'Old'}]}, {'id':'effort','name':'Effort','category':'thought_level','type':'select','currentValue':'low','options':[{'value':'low','name':'Low'}]}]
            if scenario in ('manual_mode_snapshot', 'manual_mode_removed'): res['configOptions'][0]['currentValue'] = 'custom'
        if scenario in ('config_modes', 'config_modes_empty', 'config_modes_with_session', 'config_modes_update', 'native_modes_update', 'config_modes_response', 'config_modes_initial_response', 'config_modes_removed', 'mode_update_before_response') and session_counter == 1:
            res['configOptions'] = [{'id':'permission-mode','name':'Mode','category':'mode','type':'select','currentValue':'bypassPermissions','options':[{'group':'modes','name':'Modes','options':[{'value':'bypassPermissions','name':'Bypass'},{'value':'custom','name':'Custom'}]}]}]
            if scenario in ('config_modes_response', 'config_modes_removed', 'mode_update_before_response'): res['configOptions'][0]['currentValue'] = 'custom'
            if scenario in ('config_modes_with_session', 'native_modes_update'):
                res['modes'] = {'currentModeId':'native','availableModes':[{'id':'native','name':'Native'}]}
            elif scenario == 'config_modes_empty':
                res['modes'] = {'currentModeId':'unused','availableModes':[]}
        reply(msg['id'], res)
        if scenario == 'commands_inspect':
            update(sess_id, {'sessionUpdate':'available_commands_update','availableCommands':[{'name':'goal','description':'Set a goal'}]})
    elif method == 'session/set_mode':
        if scenario in ('config_modes', 'config_modes_empty', 'config_modes_update', 'config_modes_response', 'config_modes_initial_response', 'config_modes_removed'):
            send({'jsonrpc':'2.0','id':msg['id'],'error':{'code':-32601,'message':'Use config option'}})
            continue
        selected_mode = msg.get('params', {}).get('modeId')
        if scenario == 'native_mode_response_race':
            update(sess_id, {'sessionUpdate':'current_mode_update','currentModeId':'native'})
            time.sleep(0.05)
        reply(msg['id'], {})
    elif method == 'session/set_config_option':
        if scenario == 'reject_runtime_config':
            send({'jsonrpc':'2.0','id':msg['id'],'error':{'code':-32000,'message':'configuration rejected'}})
            continue
        if scenario in ('config_modes_with_session', 'native_modes_update'):
            send({'jsonrpc':'2.0','id':msg['id'],'error':{'code':-32601,'message':'Use session mode'}})
            continue
        call_order.append('set_config_option')
        val = msg.get('params', {}).get('value')
        if isinstance(val, dict):
            val = val.get('value', val)
        selected_model = val
        if scenario in ('config_modes', 'config_modes_with_session') and msg.get('params', {}).get('configId') == 'permission-mode': selected_mode = val
        if msg.get('params', {}).get('configId') == 'reasoning': effort_by_session[msg['params']['sessionId']] = val
        if scenario in ('config_modes_response', 'config_modes_initial_response') and val == 'code' and msg['params'].get('configId') != 'new-mode':
            send({'jsonrpc':'2.0','id':msg['id'],'error':{'code':-32602,'message':'Wrong mode config'}})
            continue
        if (scenario == 'initial_mode_snapshot' and val == 'custom') or (scenario == 'manual_mode_snapshot' and val == 'bypassPermissions'):
            reply(msg['id'], {'configOptions':[{'id':'mode','name':'Mode','category':'mode','type':'select','currentValue':'ask','options':[{'value':'ask','name':'Ask'}]}, {'id':'model','name':'Model','category':'model','type':'select','currentValue':'new','options':[{'value':'new','name':'New'}]}, {'id':'effort','name':'Effort','category':'thought_level','type':'select','currentValue':'high','options':[{'value':'high','name':'High'}]}]})
        elif scenario == 'manual_mode_removed' and val == 'bypassPermissions':
            reply(msg['id'], {'configOptions':[{'id':'mode','name':'Mode','category':'mode','type':'select','currentValue':'ask','options':[{'value':'ask','name':'Ask'}]}]})
        elif scenario == 'mode_update_before_response' and val == 'bypassPermissions':
            update(sess_id, {'sessionUpdate':'config_option_update','configOptions':[{'id':'new-mode','name':'Mode','category':'mode','type':'select','currentValue':'ask','options':[{'value':'ask','name':'Ask'}]}]})
            time.sleep(0.05)
            reply(msg['id'], {'configOptions':[{'id':'permission-mode','name':'Mode','category':'mode','type':'select','currentValue':val,'options':[{'value':'bypassPermissions','name':'Bypass'},{'value':'custom','name':'Custom'}]}]})
        elif (scenario == 'config_modes_response' and val == 'bypassPermissions') or (scenario == 'config_modes_initial_response' and val == 'custom'):
            reply(msg['id'], {'configOptions':[{'id':'new-mode','name':'Mode','category':'mode','type':'select','currentValue':'ask','options':[{'value':'ask','name':'Ask'},{'value':'code','name':'Code'}]}]})
        elif scenario in ('config_modes', 'config_modes_empty', 'config_modes_update') and msg.get('params', {}).get('configId') == 'permission-mode':
            reply(msg['id'], {'configOptions':[{'id':'permission-mode','name':'Mode','category':'mode','type':'select','currentValue':val,'options':[{'group':'modes','name':'Modes','options':[{'value':'bypassPermissions','name':'Bypass'},{'value':'custom','name':'Custom'}]}]}]})
        elif scenario in ('config_modes_update', 'config_modes_response', 'config_modes_initial_response', 'model_modes_response', 'effort_modes_response') and msg.get('params', {}).get('configId') == 'new-mode':
            reply(msg['id'], {'configOptions':[{'id':'new-mode','name':'Mode','category':'mode','type':'select','currentValue':val,'options':[{'value':'ask','name':'Ask'},{'value':'code','name':'Code'}]}]})
        elif scenario in ('model_modes_response', 'model_native_modes_response') and msg.get('params', {}).get('configId') == 'model-select':
            reply(msg['id'], {'configOptions':[{'id':'model-select','name':'Model','category':'model','type':'select','currentValue':val,'options':[{'value':'old','name':'Old'},{'value':'new','name':'New'}]}, {'id':'new-mode','name':'Mode','category':'mode','type':'select','currentValue':'ask','options':[{'value':'ask','name':'Ask'},{'value':'code','name':'Code'}]}]})
        elif scenario == 'model_response_rewrite' and msg.get('params', {}).get('configId') == 'model-select':
            reply(msg['id'], {'configOptions':[{'id':'new-model','name':'Model','category':'model','type':'select','currentValue':'final','options':[{'value':'final','name':'Final Model'}]}, {'id':'mode','name':'Mode','category':'mode','type':'select','currentValue':'auto','options':[{'value':'auto','name':'Auto'}]}]})
        elif scenario == 'effort_modes_response' and msg.get('params', {}).get('configId') == 'reasoning':
            reply(msg['id'], {'configOptions':[{'id':'reasoning','name':'Effort','category':'thought_level','type':'select','currentValue':val,'options':[{'value':'minimal','name':'Minimal'},{'value':'xhigh','name':'Extra high'}]}, {'id':'new-mode','name':'Mode','category':'mode','type':'select','currentValue':'ask','options':[{'value':'ask','name':'Ask'},{'value':'code','name':'Code'}]}]})
        elif scenario == 'effort_response_rewrite' and msg.get('params', {}).get('configId') == 'reasoning':
            reply(msg['id'], {'configOptions':[{'id':'new-reasoning','name':'Effort','category':'thought_level','type':'select','currentValue':'max','options':[{'value':'max','name':'Maximum'}]}]})
        elif scenario == 'effort_response_removed' and msg.get('params', {}).get('configId') == 'reasoning':
            reply(msg['id'], {'configOptions':[]})
        elif scenario in ('effort_inspect', 'effort_title', 'effort_model_default') and msg.get('params', {}).get('configId') == 'reasoning':
            opts = [{'id':'reasoning','name':'Effort','category':'thought_level','type':'select','currentValue':val,'options':[{'value':'minimal','name':'Minimal'},{'value':'xhigh','name':'Extra high'}]}]
            update(msg['params']['sessionId'], {'sessionUpdate':'config_option_update','configOptions':opts})
            reply(msg['id'], {'configOptions':opts})
        elif scenario == 'effort_model' and msg.get('params', {}).get('configId') == 'model-select':
            reply(msg['id'], {'configOptions':[{'id':'reasoning','name':'Effort','category':'thought_level','type':'select','currentValue':'minimal','options':[{'value':'minimal','name':'Minimal'}]}, {'id':'model-select','name':'Model','category':'model','type':'select','currentValue':val,'options':[{'value':'old','name':'Old'},{'value':'new','name':'New'}]}]})
        elif scenario == 'effort_model_remove' and msg.get('params', {}).get('configId') == 'model-select':
            reply(msg['id'], {'configOptions':[{'id':'model-select','name':'Model','category':'model','type':'select','currentValue':val,'options':[{'value':'old','name':'Old'},{'value':'new','name':'New'}]}]})
        elif scenario == 'effort_model_default' and msg.get('params', {}).get('configId') == 'model-select':
            reply(msg['id'], {'configOptions':[{'id':'reasoning','name':'Effort','category':'thought_level','type':'select','currentValue':'xhigh','options':[{'value':'minimal','name':'Minimal'},{'value':'xhigh','name':'Extra high'}]}, {'id':'model-select','name':'Model','category':'model','type':'select','currentValue':val,'options':[{'value':'old','name':'Old'},{'value':'new','name':'New'}]}]})
        elif scenario == 'model_update_before_response' and msg.get('params', {}).get('configId') == 'model-select':
            update(sess_id, {'sessionUpdate':'config_option_update','configOptions':[{'id':'model-select','name':'Model','category':'model','type':'select','currentValue':'updated-model','options':[{'value':'updated-model','name':'Updated Model'}]}]})
            time.sleep(0.05)
            reply(msg['id'], {'configOptions':[{'id':'model-select','name':'Model','category':'model','type':'select','currentValue':val,'options':[{'value':'claude-3-5-haiku-latest','name':'Claude 3.5 Haiku'}]}]})
        elif scenario in ('models', 'model_apply', 'model_inspect', 'model_update', 'team_model_crash') and msg.get('params', {}).get('configId') == 'model-select':
            reply(msg['id'], {'configOptions':[{'id':'model-select','name':'Model','category':'model','type':'select','currentValue':val,'options':[{'value':'claude-3-5-haiku-latest','name':'Claude 3.5 Haiku'},{'value':'codex-luna-mini','name':'Codex Luna Mini'},{'value':'opencode-free-model','name':'Free Community Model'},{'value':'gpt-4o','name':'Standard Model'}]}]})
        else:
            reply(msg['id'], {'configOptions': []})
        if scenario == 'model_update':
            update(sess_id, {
                'sessionUpdate': 'config_option_update',
                'configOptions': [{
                    'id': 'model-select',
                    'name': 'Model',
                    'category': 'model',
                    'type': 'select',
                    'currentValue': 'updated-model',
                    'options': [
                        {'value': 'claude-3-5-haiku-latest', 'name': 'Claude 3.5 Haiku'},
                        {'value': 'updated-model', 'name': 'Updated Model'}
                    ]
                }]
            })
    elif method == 'session/prompt':
        call_order.append('prompt')
        prompt_id = msg['id']
        prompt_session = msg.get('params', {}).get('sessionId', 'session-1')
        session_prompts[prompt_session] = prompt_id
        prompt_text = msg['params']['prompt'][0]['text']
        if scenario == 'effort_title' and 'Generate a short plain-text title' in prompt_text:
            update(prompt_session, {'sessionUpdate':'agent_message_chunk','content':{'type':'text','text':'Title effort '+str(effort_by_session.get(prompt_session, 'default'))}})
            reply(prompt_id, {'stopReason':'end_turn'})
            continue
        if 'Generate a short plain-text title' in prompt_text:
            if scenario == 'title_fail':
                send({'jsonrpc':'2.0','id':prompt_id,'error':{'code':-32000,'message':'Title generation failed'}})
                continue
            if scenario == 'title_cancel':
                with open(sys.argv[2], 'w') as marker: marker.write('started')
                continue
            if scenario == 'title_timeout':
                time.sleep(35)
                continue
            update(prompt_session, {'sessionUpdate':'agent_message_chunk','content':{'type':'text','text':f'"{selected_model}"\n'}})
            reply(prompt_id, {'stopReason':'end_turn'})
            continue
        turn += 1
        if scenario.startswith('orch_'):
            plan_json = '```json\n' + json.dumps([{'id':'a','title':'Revised A','harness':'codex'},{'id':'b','title':'New B','harness':'codex','dependencies':['a']}]) + '\n```'
            if selected_mode != 'plan':
                send({'jsonrpc':'2.0','id':prompt_id,'error':{'code':-32000,'message':'not in plan mode: '+str(selected_mode)}})
                continue
            if scenario == 'orch_malformed':
                update(prompt_session, {'sessionUpdate':'agent_message_chunk','content':{'type':'text','text':'I would split the work but here is no plan.'}})
                reply(prompt_id, {'stopReason':'end_turn'})
                continue
            if scenario == 'orch_mutate':
                with open(os.path.join(cwd, 'stray.txt'), 'w') as stray: stray.write('changed')
            if scenario == 'orch_slow': time.sleep(0.8)
            if scenario == 'orch_mode_leave':
                update(prompt_session, {'sessionUpdate':'current_mode_update','currentModeId':'default'})
                continue
            if scenario in ('orch_write', 'orch_fetch'):
                orch_pending = (prompt_id, prompt_session, plan_json)
                kind, title = ('fetch', 'Fetch https://example.invalid') if scenario == 'orch_fetch' else ('edit', 'Edit src/main.rs')
                send({'jsonrpc':'2.0','id':77,'method':'session/request_permission','params':{'sessionId':prompt_session,'toolCall':{'toolCallId':'edit-1','title':title,'kind':kind},'options':[{'optionId':'yes','name':'Allow','kind':'allow_once'},{'optionId':'no','name':'Deny','kind':'reject_once'}]}})
                continue
            update(prompt_session, {'sessionUpdate':'agent_message_chunk','content':{'type':'text','text':'Plan:\n' + plan_json}})
            reply(prompt_id, {'stopReason':'end_turn'})
            continue
        if scenario == 'native_mode_notification':
            update(prompt_session, {'sessionUpdate':'current_mode_update','currentModeId':'other'})
            update(prompt_session, {'sessionUpdate':'agent_message_chunk','content':{'type':'text','text':'Mode updated'}})
            reply(prompt_id, {'stopReason':'end_turn'})
            continue
        if scenario == 'native_mode_response_race':
            update(prompt_session, {'sessionUpdate':'agent_message_chunk','content':{'type':'text','text':'Ready'}})
            reply(prompt_id, {'stopReason':'end_turn'})
            continue
        if scenario == 'model_same_update':
            update(prompt_session, {'sessionUpdate':'config_option_update','configOptions':[{'id':'model-select','name':'Model','category':'model','type':'select','currentValue':'old','options':[{'value':'old','name':'Old'},{'value':'new','name':'New'},{'value':'extra','name':'Extra'}]}, {'id':'mode','name':'Mode','category':'mode','type':'select','currentValue':'auto','options':[{'value':'auto','name':'Auto'}]}]})
            update(prompt_session, {'sessionUpdate':'agent_message_chunk','content':{'type':'text','text':'Catalog updated'}})
            reply(prompt_id, {'stopReason':'end_turn'})
            continue
        if scenario in ('config_modes_update', 'native_modes_update'):
            update(prompt_session, {'sessionUpdate':'config_option_update','configOptions':[{'id':'new-mode','name':'Mode','category':'mode','type':'select','currentValue':'ask','options':[{'value':'ask','name':'Ask'},{'value':'code','name':'Code'}]}]})
            update(prompt_session, {'sessionUpdate':'agent_message_chunk','content':{'type':'text','text':'Mode updated'}})
            reply(prompt_id, {'stopReason':'end_turn'})
            continue
        if scenario in ('multi_turn', 'models'):
            update(prompt_session, {'sessionUpdate':'agent_message_chunk','content':{'type':'text','text':json.dumps({'turn': turn, 'channel': prompt_session, 'prompt': prompt_text})}})
            reply(prompt_id, {'stopReason':'end_turn'})
            continue
        if scenario == 'steer' and turn > 1:
            update(prompt_session, {'sessionUpdate':'agent_message_chunk','content':{'type':'text','text':prompt_text}})
            reply(prompt_id, {'stopReason':'end_turn'})
            continue
        if scenario in ('inspect', 'multi_turn_inspect', 'commands_inspect'):
            update(prompt_session, {'sessionUpdate':'agent_message_chunk','content':{'type':'text','text':json.dumps({'cwd':cwd,'prompt':prompt_text,'turn':turn})}})
            reply(prompt_id, {'stopReason':'end_turn'})
            continue
        if scenario in ('model_removed_update', 'effort_removed_update'):
            update(prompt_session, {'sessionUpdate':'config_option_update','configOptions':[]})
            update(prompt_session, {'sessionUpdate':'agent_message_chunk','content':{'type':'text','text':'updated'}})
            reply(prompt_id, {'stopReason':'end_turn'})
            continue
        if scenario == 'reject_runtime_config':
            update(prompt_session, {'sessionUpdate':'agent_message_chunk','content':{'type':'text','text':'Ready'}})
            reply(prompt_id, {'stopReason':'end_turn'})
            continue
        if scenario in ('model_inspect', 'effort_inspect', 'effort_model', 'effort_model_remove', 'effort_model_default', 'model_reset_empty', 'config_modes_response', 'config_modes_initial_response', 'config_modes_removed', 'model_modes_response', 'model_native_modes_response', 'effort_modes_response', 'boolean_mode_only', 'initial_mode_snapshot', 'manual_mode_snapshot', 'manual_mode_removed', 'effort_response_rewrite', 'effort_response_removed', 'model_response_rewrite', 'model_update_before_response', 'mode_update_before_response'):
            update(prompt_session, {'sessionUpdate':'agent_message_chunk','content':{'type':'text','text':json.dumps({'selected_model': selected_model, 'call_order': call_order})}})
            reply(prompt_id, {'stopReason':'end_turn'})
            continue
        if scenario == 'capabilities':
            fs = client_caps.get('fs')
            read_val = 'none' if fs is None else str(fs.get('readTextFile'))
            write_val = 'none' if fs is None else str(fs.get('writeTextFile'))
            term_val = str(client_caps.get('terminal'))
            send({'jsonrpc':'2.0','id':prompt_id,'error':{'code':-32000,'message':f'CAPS terminal={term_val} read={read_val} write={write_val}'}})
            continue
        if scenario == 'team_model_crash':
            update(prompt_session, {'sessionUpdate':'agent_message_chunk','content':{'type':'text','text':json.dumps({'selected_model':selected_model})}})
            sys.exit(7)
        if scenario == 'crash': sys.exit(7)
        if scenario in ('max_tokens', 'max_turn_requests', 'refusal'):
            reply(prompt_id, {'stopReason':scenario})
            continue
        if scenario == 'allow': update(prompt_session, {'sessionUpdate':'agent_thought_chunk','content':{'type':'text','text':cwd}})
        for i in range(50): update(prompt_session, {'sessionUpdate':'agent_message_chunk','content':{'type':'text','text':'x'}})
        update(prompt_session, {'sessionUpdate':'tool_call','toolCallId':'tool','title':'Write file','kind':'edit','status':'pending'})
        if scenario == 'collision': permission(1, prompt_session); permission('1', prompt_session)
        elif scenario.startswith(('supersede_', 'terminal_request_')) or scenario in ('permission_duplicate', 'permission_change_after_allow', 'allow', 'deny', 'deny_only', 'stop', 'stubborn', 'group', 'steer', 'allow_always', 'permission_diff', 'permission_path', 'permission_denied', 'permission_large', 'permission_many', 'permission_buffered', 'permission_other', 'permission_empty', 'permission_revised', 'permission_aggregate'): permission(9, prompt_session)
        else: reply(prompt_id, {'stopReason':'end_turn'})
        if scenario == 'supersede_request': permission(10, prompt_session)
        if scenario.startswith('supersede_') and scenario != 'supersede_request':
            diff = {'type':'diff','path':'src/example.txt','oldText':'old\n','newText':'new\npassword=supersecretvalue\n'}
            upd = {'sessionUpdate':'tool_call_update','toolCallId':'other' if scenario == 'supersede_other' else 'tool'}
            if scenario in ('supersede_completed', 'supersede_failed'): upd['status'] = scenario[len('supersede_'):]
            elif scenario == 'supersede_empty': upd['content'] = []
            elif scenario == 'supersede_metadata': upd['status'] = 'in_progress'
            else: upd['content'] = [dict(diff, newText='changed\n') if scenario in ('supersede_changed', 'supersede_other', 'supersede_full') else diff]
            if scenario == 'supersede_full': upd.update({'sessionUpdate':'tool_call','title':'Write file','kind':'edit','status':'in_progress'})
            if scenario == 'supersede_full_completed': upd.update({'sessionUpdate':'tool_call','title':'Write file','kind':'edit','status':'completed'})
            update(prompt_session, upd)
        if scenario in ('stop', 'stubborn', 'group'): update(prompt_session, {'sessionUpdate':'agent_thought_chunk','content':{'type':'text','text':str(os.getpid())}})
        if scenario in ('collision', 'allow', 'deny', 'deny_only', 'stop', 'stubborn', 'group', 'steer', 'allow_always'):
            update(prompt_session, {'sessionUpdate':'tool_call_update','toolCallId':'tool','status':'in_progress'})
    elif method == 'session/cancel':
        if scenario == 'title_cancel' and msg.get('params', {}).get('sessionId') != 'session-1':
            with open(sys.argv[2], 'w') as marker: marker.write('cancelled')
        if scenario not in ('stubborn', 'group'): reply(prompt_id, {'stopReason':'cancelled'})
    elif 'id' in msg and 'result' in msg:
        answers[(type(msg['id']).__name__, str(msg['id']))] = msg['result']['outcome']
        req_id = str(msg['id'])
        sess_id = permission_sessions.get(req_id, 'session-1')
        p_id = permission_prompts.get(req_id, session_prompts.get(sess_id))
        if scenario == 'collision' and len(answers) == 2:
            a = answers[('int','1')]; b = answers[('str','1')]
            text = 'correct' if a.get('optionId') == 'yes' and b.get('optionId') == 'no' else 'incorrect'
            update(sess_id, {'sessionUpdate':'agent_message_chunk','content':{'type':'text','text':text}})
            if p_id: reply(p_id, {'stopReason':'end_turn'})
        elif scenario in ('orch_write', 'orch_fetch'):
            if msg['result']['outcome'].get('optionId') != 'no': sys.exit(8)
            update(orch_pending[1], {'sessionUpdate':'agent_message_chunk','content':{'type':'text','text':'Edit was denied.\n' + orch_pending[2]}})
            reply(orch_pending[0], {'stopReason':'end_turn'})
        elif scenario == 'supersede_request':
            outcome = msg['result']['outcome']
            update(sess_id, {'sessionUpdate':'agent_message_chunk','content':{'type':'text','text':'response-'+req_id+'='+outcome.get('optionId', outcome['outcome'])}})
            update(sess_id, {'sessionUpdate':'tool_call_update','toolCallId':'other','status':'in_progress'})
        elif scenario in ('supersede_changed', 'supersede_completed', 'supersede_failed', 'supersede_unknown', 'supersede_empty', 'supersede_full', 'supersede_full_completed', 'terminal_request_completed', 'terminal_request_failed'):
            update(sess_id, {'sessionUpdate':'agent_message_chunk','content':{'type':'text','text':'outcome='+msg['result']['outcome']['outcome']}})
            update(sess_id, {'sessionUpdate':'tool_call_update','toolCallId':'other','status':'in_progress'})
        elif scenario in ('supersede_same', 'supersede_other', 'supersede_metadata', 'permission_duplicate', 'permission_change_after_allow', 'allow','deny','deny_only','steer','allow_always', 'permission_diff', 'permission_path', 'permission_denied', 'permission_large', 'permission_many', 'permission_buffered', 'permission_other', 'permission_empty', 'permission_revised', 'permission_aggregate'):
            opt = msg['result']['outcome'].get('optionId')
            expected = 'no' if scenario in ('deny','deny_only','permission_other','permission_denied') else ('always' if scenario == 'allow_always' else 'yes')
            if opt != expected: sys.exit(8)
            if scenario.startswith('permission_') or scenario in ('supersede_same', 'supersede_other', 'supersede_metadata'): update(sess_id, {'sessionUpdate':'agent_message_chunk','content':{'type':'text','text':'answer='+str(opt)}})
            if scenario == 'permission_change_after_allow': update(sess_id, {'sessionUpdate':'tool_call_update','toolCallId':'tool','content':[{'type':'diff','path':'src/example.txt','oldText':'old\n','newText':'after\n'}]})
            update(sess_id, {'sessionUpdate':'tool_call_update','toolCallId':'tool','status':'completed'})
            if p_id: reply(p_id, {'stopReason':'end_turn'})
if scenario in ('stubborn', 'group'): time.sleep(30)
"#;

fn setup() -> (Runner, i64, Arc<TaskControl>, watch::Receiver<bool>, PlanTask) {
    let store = Store::open(":memory:").unwrap();
    let session = store.create_session("active").unwrap();
    let runner = Runner::with_emitter(store.clone(), Arc::new(|_, _| {}));
    let (stop, receiver) = watch::channel(false);
    let control = Arc::new(TaskControl {
        events: Arc::new(Mutex::new(EventWriter::new(store, session, "task".into(), runner.emit.clone()))),
        pending: Mutex::new(HashMap::new()),
        active_session: Mutex::new(None),
        send_queue: Mutex::new(SendQueue { messages: VecDeque::new(), closed: false }),
        turn_started: Mutex::new(Some(std::time::Instant::now())),
        prompt_notify: Arc::new(tokio::sync::Notify::new()),
        abort: Mutex::new(None),
        preserve_worktree: AtomicBool::new(false),
        keep_worktree: AtomicBool::new(false),
        dequeue_hook: Mutex::new(None),
        revision: 1,
        stop,
    });
    runner.registry.lock().unwrap().running.insert((session, "task".into()), control.clone());
    let task = PlanTask { id: "task".into(), title: "Do the task".into(), team: "".into(), pinned: false, prompt: None, base_branch: None, start_commit: None, harness: "fake".into(), model: None, effort: None, worktree: false, files: vec![], dependencies: vec![], estimated_tokens: None, status: "running".into() };
    (runner, session, control, receiver, task)
}

pub(crate) fn launch(scenario: &str) -> agent::LaunchSpec {
    agent::LaunchSpec { program: PathBuf::from("python3"), args: vec!["-u".into(), "-c".into(), FAKE.into(), scenario.into()] }
}

async fn wait_for(store: &Store, session: i64, kind: &str, count: usize) -> Vec<crate::db::Event> {
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let events = store.events(session, 0, 1000).unwrap();
            if events.iter().filter(|event| event.kind == kind).count() >= count { return events; }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }).await.expect("agent did not produce the expected events")
}

#[test]
fn duplicate_path_preview_discloses_omitted_versions() {
    // [ADR-0017.D3] An incomplete preview must disclose omitted versions.
    tauri::async_runtime::block_on(async {
        let (runner, session, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.execute(session, &task, &cwd, control, stop, launch("permission_duplicate"), Duration::from_secs(5)).await });
        let events = wait_for(&runner.store, session, "permission_request", 1).await;
        let request = events.iter().find(|event| event.kind == "permission_request").unwrap();
        let diffs = request.payload["proposed_diffs"].as_array().unwrap();
        assert_eq!(diffs.len(), 1);
        assert!(diffs[0]["diff"].as_str().unwrap().contains("+latest"));
        assert_eq!(request.payload["proposed_diffs_truncated"], true);
        runner.respond(session, "task", request.payload["request_id"].as_str().unwrap(), "allow").unwrap();
        runner.stop(session, "task").unwrap();
        handle.await.unwrap().unwrap();
    });
}

#[test]
fn terminal_permission_snapshots_cannot_be_approved() {
    // [ADR-0017.D2] A terminal tool cannot leave an actionable permission request.
    tauri::async_runtime::block_on(async {
        for scenario in ["terminal_request_completed", "terminal_request_failed"] {
            let (runner, session, control, stop, task) = setup();
            let worker = runner.clone();
            let cwd = std::env::temp_dir().to_string_lossy().into_owned();
            let handle = tauri::async_runtime::spawn(async move { worker.execute(session, &task, &cwd, control, stop, launch(scenario), Duration::from_secs(5)).await });
            let events = wait_for(&runner.store, session, "permission_resolved", 1).await;
            let request = events.iter().find(|event| event.kind == "permission_request").unwrap();
            let id = request.payload["request_id"].as_str().unwrap();
            assert_eq!(runner.respond(session, "task", id, "allow").unwrap_err(), "permission request is not pending");
            assert!(events.iter().any(|event| event.kind == "permission_resolved" && event.payload["request_id"] == id && event.payload["decision"] == "cancelled"));
            let events = wait_for(&runner.store, session, "agent_message", 2).await;
            assert!(events.iter().any(|event| event.kind == "agent_message" && event.payload["text"] == "outcome=cancelled"));
            runner.stop(session, "task").unwrap();
            handle.await.unwrap().unwrap();
        }
    });
}

#[test]
fn queued_permission_markers_invalidate_only_the_changed_tool() {
    // [ADR-0017.D2] Updates received before worker registration still cancel stale requests.
    let first = Arc::new(AtomicBool::new(false));
    let second = Arc::new(AtomicBool::new(false));
    let other = Arc::new(AtomicBool::new(false));
    let other_session = Arc::new(AtomicBool::new(false));
    let tool = events::scoped_tool_id("session-a", "tool");
    let other_tool = events::scoped_tool_id("session-a", "other");
    let content = json!([{"type": "diff", "newText": "original"}]);
    let mut queued = vec![
        QueuedPermission { tool_id: tool.clone(), content: Some(content.clone()), superseded: first.clone() },
        QueuedPermission { tool_id: tool.clone(), content: Some(content.clone()), superseded: second.clone() },
        QueuedPermission { tool_id: other_tool.clone(), content: Some(content.clone()), superseded: other.clone() },
        QueuedPermission { tool_id: events::scoped_tool_id("session-b", "tool"), content: Some(content.clone()), superseded: other_session.clone() },
    ];
    supersede_queued(&mut queued, &tool, Some(&content), false);
    let matching = Arc::new(AtomicBool::new(false));
    queued.push(QueuedPermission { tool_id: tool.clone(), content: Some(json!([])), superseded: matching.clone() });
    assert!(!first.load(Ordering::Relaxed));
    supersede_queued(&mut queued, &tool, Some(&json!([])), false);
    assert!(!matching.load(Ordering::Relaxed));
    assert!(first.load(Ordering::Relaxed));
    assert!(second.load(Ordering::Relaxed));
    assert!(!other.load(Ordering::Relaxed));
    assert!(!other_session.load(Ordering::Relaxed));
    supersede_queued(&mut queued, &other_tool, None, true);
    assert!(other.load(Ordering::Relaxed));
}

#[test]
fn later_tool_updates_do_not_revoke_an_answered_permission() {
    // [ADR-0017.D2] An update after the selected response is not a pending request.
    tauri::async_runtime::block_on(async {
        let (runner, session, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.execute(session, &task, &cwd, control, stop, launch("permission_change_after_allow"), Duration::from_secs(5)).await });
        let events = wait_for(&runner.store, session, "permission_request", 1).await;
        let id = events.iter().find(|event| event.kind == "permission_request").unwrap().payload["request_id"].as_str().unwrap();
        runner.respond(session, "task", id, "allow").unwrap();
        let events = wait_for(&runner.store, session, "tool_call", 3).await;
        assert!(events.iter().any(|event| event.kind == "agent_message" && event.payload["text"] == "answer=yes"));
        assert_eq!(events.iter().filter(|event| event.kind == "permission_resolved" && event.payload["request_id"] == id).count(), 1);
        assert!(events.iter().any(|event| event.kind == "permission_resolved" && event.payload["request_id"] == id && event.payload["decision"] == "allow"));
        runner.stop(session, "task").unwrap();
        handle.await.unwrap().unwrap();
    });
}

#[test]
fn response_waiting_on_supersession_cannot_approve() {
    // [ADR-0017.D2] The pending lock linearizes a concurrent response after invalidation.
    let (runner, session, control, _, _) = setup();
    let (answer, mut receiver) = oneshot::channel();
    let content = json!([{"type": "diff", "newText": "old"}]);
    let mut pending = control.pending.lock().unwrap();
    pending.insert("request".into(), PendingPermission {
        allow: Some(PermissionOptionId::new("yes")), deny: None, allow_always: None,
        tool_id: "tool".into(), content: Some(content), meta: Default::default(), answer,
    });
    std::thread::scope(|scope| {
        let (started, ready) = std::sync::mpsc::channel();
        let response = scope.spawn(move || {
            started.send(()).unwrap();
            runner.respond(session, "task", "request", "allow")
        });
        ready.recv().unwrap();
        supersede_permissions(&mut pending, &mut control.events.lock().unwrap(), "tool", Some(&json!([])), false).unwrap();
        drop(pending);
        assert_eq!(response.join().unwrap().unwrap_err(), "permission request is not pending");
    });
    assert_eq!(receiver.try_recv().unwrap(), RequestPermissionOutcome::Cancelled);
}

#[test]
fn newer_permission_supersedes_the_older_proposal() {
    // [ADR-0017.D2] A later proposal invalidates only the older pending request.
    tauri::async_runtime::block_on(async {
        let (runner, session, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.execute(session, &task, &cwd, control, stop, launch("supersede_request"), Duration::from_secs(5)).await });
        let events = wait_for(&runner.store, session, "permission_request", 2).await;
        let requests: Vec<_> = events.iter().filter(|event| event.kind == "permission_request").collect();
        let old = requests[0].payload["request_id"].as_str().unwrap();
        let new = requests[1].payload["request_id"].as_str().unwrap();
        assert_eq!(runner.respond(session, "task", old, "allow").unwrap_err(), "permission request is not pending");
        runner.respond(session, "task", new, "allow").unwrap();
        let events = wait_for(&runner.store, session, "agent_message", 3).await;
        assert!(events.iter().any(|event| event.kind == "agent_message" && event.payload["text"] == "response-9=cancelled"));
        assert!(events.iter().any(|event| event.kind == "agent_message" && event.payload["text"] == "response-10=yes"));
        runner.stop(session, "task").unwrap();
        handle.await.unwrap().unwrap();
    });
}

#[test]
fn superseded_permissions_cancel_without_affecting_other_or_unchanged_tools() {
    // [ADR-0017.D2] Changes and terminal updates cannot approve an outdated request.
    tauri::async_runtime::block_on(async {
        for scenario in ["supersede_changed", "supersede_completed", "supersede_failed", "supersede_same", "supersede_other", "supersede_metadata", "supersede_unknown", "supersede_empty", "supersede_full", "supersede_full_completed"] {
            let (runner, session, control, stop, task) = setup();
            let worker = runner.clone();
            let cwd = std::env::temp_dir().to_string_lossy().into_owned();
            let handle = tauri::async_runtime::spawn(async move { worker.execute(session, &task, &cwd, control, stop, launch(scenario), Duration::from_secs(5)).await });
            let events = wait_for(&runner.store, session, "tool_call", 2).await;
            let id = events.iter().find(|event| event.kind == "permission_request").unwrap().payload["request_id"].as_str().unwrap();
            if matches!(scenario, "supersede_same" | "supersede_other" | "supersede_metadata") {
                runner.respond(session, "task", id, "allow").unwrap();
                let events = wait_for(&runner.store, session, "agent_message", 2).await;
                assert!(events.iter().any(|event| event.kind == "agent_message" && event.payload["text"] == "answer=yes"));
            } else {
                assert_eq!(runner.respond(session, "task", id, "allow").unwrap_err(), "permission request is not pending");
                let events = wait_for(&runner.store, session, "agent_message", 2).await;
                assert!(events.iter().any(|event| event.kind == "permission_resolved" && event.payload["request_id"] == id && event.payload["decision"] == "cancelled"));
                assert!(events.iter().any(|event| event.kind == "agent_message" && event.payload["text"] == "outcome=cancelled"));
                assert!(!events.iter().any(|event| event.kind == "permission_resolved" && event.payload["decision"] == "allow"));
            }
            runner.stop(session, "task").unwrap();
            handle.await.unwrap().unwrap();
        }
    });
}

#[test]
fn permission_proposed_diffs_are_bounded_correlated_and_answerable() {
    // [ADR-0027.D3] Preview only ACP-provided proposed changes and preserve permission responses.
    tauri::async_runtime::block_on(async {
        for scenario in ["permission_diff", "permission_path", "permission_denied", "permission_buffered", "permission_other", "permission_empty", "permission_large", "permission_many", "permission_revised", "permission_aggregate"] {
            let (runner, session, control, stop, task) = setup();
            let worker = runner.clone();
            let cwd = std::env::temp_dir().to_string_lossy().into_owned();
            let handle = tauri::async_runtime::spawn(async move { worker.execute(session, &task, &cwd, control, stop, launch(scenario), Duration::from_secs(5)).await });
            let events = wait_for(&runner.store, session, "permission_request", 1).await;
            let request = events.iter().find(|event| event.kind == "permission_request").unwrap();
            let diffs = request.payload.get("proposed_diffs");
            match scenario {
                "permission_diff" | "permission_denied" => {
                    let diff = &diffs.unwrap()[0];
                    assert_eq!(diff["path"], "src/example.txt");
                    assert!(diff["diff"].as_str().unwrap().contains("+new"));
                    assert!(!diff["diff"].as_str().unwrap().contains("supersecretvalue"));
                    assert!(diff["diff"].as_str().unwrap().contains("[REDACTED]"));
                }
                "permission_path" => {
                    let diff = &diffs.unwrap()[0];
                    assert_eq!(diff["path"], "src/file\\nname");
                    assert_eq!(diff["path_escaped"], true);
                    assert!(!diff["diff"].as_str().unwrap().contains("file\nname"));
                }
                "permission_large" => assert_eq!(diffs.unwrap()[0]["diff"], "Diff unavailable: size limit exceeded"),
                "permission_many" => {
                    assert_eq!(diffs.unwrap().as_array().unwrap().len(), 32);
                    assert_eq!(request.payload["proposed_diffs_truncated"], true);
                }
                "permission_revised" => {
                    let diffs = diffs.unwrap().as_array().unwrap();
                    assert_eq!(diffs.len(), 1);
                    assert!(diffs[0]["diff"].as_str().unwrap().contains("+revised"));
                    assert!(!diffs[0]["diff"].as_str().unwrap().contains("+new"));
                }
                "permission_buffered" | "permission_other" => {
                    assert!(diffs.is_none());
                    assert_eq!(request.payload["proposed_diffs_unavailable"], true);
                }
                "permission_aggregate" => {
                    assert_eq!(request.payload["proposed_diffs_truncated"], true);
                    assert!(diffs.unwrap().to_string().len() <= 256 * 1024);
                }
                _ => assert!(diffs.is_none()),
            }
            let id = request.payload["request_id"].as_str().unwrap();
            let decision = if matches!(scenario, "permission_other" | "permission_denied") { "deny" } else { "allow" };
            runner.respond(session, "task", id, decision).unwrap();
            let events = wait_for(&runner.store, session, "agent_message", 2).await;
            let answer = if decision == "deny" { "answer=no" } else { "answer=yes" };
            assert!(events.iter().any(|event| event.kind == "agent_message" && event.payload["text"] == answer));
            if matches!(scenario, "permission_denied" | "permission_empty") {
                let count = if scenario == "permission_empty" { 3 } else { 2 };
                let events = wait_for(&runner.store, session, "tool_call", count).await;
                assert!(!events.iter().any(|event| event.kind == "file_changed"));
            }
            runner.stop(session, "task").unwrap();
            handle.await.unwrap().unwrap();
        }
    });
}

#[test]
fn collision_ids_are_answered_independently_and_updates_continue() {
    // [ADR-0017.D2] Distinct wire IDs 1 and "1" get independently answerable opaque IDs.
    tauri::async_runtime::block_on(async {
        let (runner, session, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.execute(session, &task, &cwd, control, stop, launch("collision"), Duration::from_secs(5)).await });
        let events = wait_for(&runner.store, session, "permission_request", 2).await;
        assert!(events.iter().any(|event| event.kind == "tool_call"));
        let ids: Vec<_> = events.iter().filter(|event| event.kind == "permission_request").map(|event| event.payload["request_id"].as_str().unwrap().to_string()).collect();
        assert_ne!(ids[0], ids[1]);
        runner.respond(session, "task", &ids[0], "allow").unwrap();
        runner.respond(session, "task", &ids[1], "deny").unwrap();
        let events = wait_for(&runner.store, session, "agent_message", 2).await;
        assert!(events.iter().any(|event| event.kind == "agent_message" && event.payload["text"] == "correct"), "events: {events:?}");
        assert_eq!(events.iter().filter(|event| event.kind == "permission_resolved").count(), 2);
        runner.stop(session, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

#[test]
fn handshake_timeout_is_a_failure() {
    // [ADR-0017.D1] An unresponsive initialization is bounded.
    tauri::async_runtime::block_on(async {
        let (runner, session, control, stop, task) = setup();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let result = runner.execute(session, &task, &cwd, control, stop, launch("timeout"), Duration::from_millis(100)).await.unwrap();
        assert_eq!(result, ("failed", Some("handshake_timeout".into())));
    });
}

#[test]
fn stdout_noise_is_rejected_without_panicking() {
    // [ADR-0017.D1] Malformed stdout is handled by the SDK and valid messages continue.
    tauri::async_runtime::block_on(async {
        let (runner, session, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.execute(session, &task, &cwd, control, stop, launch("noise"), Duration::from_secs(5)).await });
        let events = wait_for(&runner.store, session, "task_state", 1).await;
        assert!(events.iter().any(|event| event.kind == "task_state" && event.payload["status"] == "review"));
        runner.stop(session, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

#[test]
fn pending_permission_does_not_block_updates_and_stop_cancels_it() {
    // [ADR-0017.D2] A pending request does not stop later updates and Stop resolves it.
    tauri::async_runtime::block_on(async {
        let (runner, session, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.execute(session, &task, &cwd, control, stop, launch("stop"), Duration::from_secs(5)).await });
        wait_for(&runner.store, session, "permission_request", 1).await;
        let events = wait_for(&runner.store, session, "tool_call", 2).await;
        assert!(events.iter().any(|event| event.kind == "tool_call" && event.payload["status"] == "in_progress"));
        let pid = events.iter().find(|event| event.kind == "agent_thought").unwrap().payload["text"].as_str().unwrap().to_string();
        runner.stop(session, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
        let alive = std::process::Command::new("kill").args(["-0", &pid]).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status().unwrap();
        assert!(!alive.success(), "agent process remains alive after stop");
        let events = runner.store.events(session, 0, 1000).unwrap();
        assert!(events.iter().any(|event| event.kind == "permission_resolved" && event.payload["decision"] == "cancelled"));
    });
}

#[test]
fn agent_crash_is_reported_as_process_exit() {
    // [ADR-0017.D1] An agent exit during a prompt is a failed task.
    tauri::async_runtime::block_on(async {
        let (runner, session, control, stop, task) = setup();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        assert_eq!(runner.execute(session, &task, &cwd, control, stop, launch("crash"), Duration::from_secs(5)).await.unwrap(), ("failed", Some("process_exited".into())));
    });
}
#[test]
fn deny_is_forwarded_to_the_agent() {
    // [ADR-0017.D2] Deny selects the offered reject-once option.
    tauri::async_runtime::block_on(async {
        let (runner, session, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.execute(session, &task, &cwd, control, stop, launch("deny"), Duration::from_secs(5)).await });
        let events = wait_for(&runner.store, session, "permission_request", 1).await;
        let id = events.iter().find(|event| event.kind == "permission_request").unwrap().payload["request_id"].as_str().unwrap();
        runner.respond(session, "task", id, "deny").unwrap();
        let events = wait_for(&runner.store, session, "permission_resolved", 1).await;
        assert!(events.iter().any(|event| event.kind == "permission_resolved" && event.payload["decision"] == "deny"));
        runner.stop(session, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

#[test]
fn approval_and_harness_limit_gate_scheduling_and_waiting_is_recorded() {
    // [ADR-0017.D1] [ADR-0083.D1] [ADR-0083.D2] Unapproved tasks cannot start; the harness limit (not an app-wide cap)
    // bounds live agents, and a task waiting for a slot records why until it gets one.
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, _, _, template) = setup();
        runner.registry.lock().unwrap().running.clear();
        runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id]).unwrap();
        runner.launch = Arc::new(|_| Some(launch("stop")));
        let tasks = (0..4).map(|index| { let mut task = template.clone(); task.id = format!("task-{index}"); task.title = format!("message {index}"); task }).collect();
        session::propose(&runner.store, session_id, tasks).unwrap();
        assert!(runner.start(session_id).is_err());
        session::approve(&runner.store, session_id, 1).unwrap();
        assert_eq!(runner.start(session_id).unwrap(), ["task-0", "task-1", "task-2", "task-3"]);
        assert!(runner.start(session_id).unwrap().is_empty());
        wait_for(&runner.store, session_id, "permission_request", 3).await;
        let waiting = wait_for(&runner.store, session_id, "task_waiting", 1).await;
        let waiting = waiting.iter().find(|event| event.kind == "task_waiting").unwrap();
        let waiter = waiting.payload["plan_task_id"].as_str().unwrap().to_owned();
        assert_eq!(waiting.payload["waiting"], true);
        assert_eq!(waiting.payload["harness"], "fake");
        assert_eq!(waiting.payload["running"], 3);
        assert_eq!(waiting.payload["limit"], 3);
        assert_eq!(waiting.payload["text"], format!("message {}", &waiter["task-".len()..]));
        let running = ["task-0", "task-1", "task-2", "task-3"].into_iter().find(|id| *id != waiter).unwrap();
        runner.stop(session_id, running).unwrap();
        wait_for(&runner.store, session_id, "permission_request", 4).await;
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        assert!(events.iter().any(|event| event.kind == "task_waiting" && event.payload["waiting"] == false && event.payload["plan_task_id"] == waiter.as_str()));
        runner.shutdown();
    });
}

#[test]
fn harness_limit_above_three_runs_every_task_at_once() {
    // [ADR-0083.D1] A harness set to 10 runs more than three agents at once; there is no app-wide cap.
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, _, _, mut template) = setup();
        runner.registry.lock().unwrap().running.clear();
        runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id]).unwrap();
        runner.store.connection().unwrap().execute("INSERT INTO settings (key,value_type,value) VALUES ('harness.claude.concurrency','string','\"10\"')", []).unwrap();
        runner.launch = Arc::new(|_| Some(launch("stop")));
        template.harness = "claude".into();
        let tasks = (0..5).map(|index| { let mut task = template.clone(); task.id = format!("task-{index}"); task }).collect();
        session::propose(&runner.store, session_id, tasks).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        assert_eq!(runner.start(session_id).unwrap().len(), 5);
        wait_for(&runner.store, session_id, "permission_request", 5).await;
        assert!(!runner.store.events(session_id, 0, 1000).unwrap().iter().any(|event| event.kind == "task_waiting"), "no task waits below the harness limit");
        runner.shutdown();
    });
}

#[test]
fn startup_recovery_marks_running_plan_tasks_interrupted() {
    // [ADR-0017.D1] An orphaned task is transitioned and the interruption is logged.
    let (runner, session_id, _, _, task) = setup();
    runner.registry.lock().unwrap().running.clear();
    session::propose(&runner.store, session_id, vec![task]).unwrap();
    session::approve(&runner.store, session_id, 1).unwrap();
    session::transition(&runner.store, session_id, "task", "running").unwrap();
    let corrupt = runner.store.create_session("active").unwrap();
    runner.store.connection().unwrap().execute("INSERT INTO session_plans (session_id, plan) VALUES (?1, '{invalid json')", [corrupt]).unwrap();
    runner.recover().unwrap();
    assert_eq!(runner.plan(session_id).unwrap().unwrap().tasks[0].status, "failed");
    let events = runner.store.events(session_id, 0, 100).unwrap();
    assert!(events.iter().any(|event| event.kind == "task_state" && event.payload["reason"] == "interrupted"));
}

/// A real `agy` binary is a shell script that runs the fake ACP agent; `launch_spec` still supplies `acp`.
fn agy_fixture(dir: &std::path::Path, scenario: &str) -> agent::LaunchSpec {
    let fake = dir.join("fake_agent.py");
    std::fs::write(&fake, FAKE).unwrap();
    let scenario_file = dir.join("scenario.txt");
    std::fs::write(&scenario_file, scenario).unwrap();
    let script = format!(
        "#!/bin/sh\nexec python3 -u \"{}\" \"$(cat \"{}\")\"\n",
        fake.display(),
        scenario_file.display()
    );
    let directory = dir.join("bin");
    std::fs::create_dir_all(&directory).unwrap();
    let executable = directory.join("agy");
    std::fs::write(&executable, script).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&executable, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    let overrides = crate::harness_paths::HarnessOverrides::default();
    agent::launch_spec("agy", directory.as_os_str(), &overrides).expect("agy launch spec")
}

fn agy_dir(label: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("bentobox-agy-{label}-{}-{:?}", std::process::id(), std::thread::current().id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn agy_session_reaches_end_turn_and_answers_permission_with_allow() {
    // [ADR-0045.D1] [ADR-0045.D2] The registered agy harness streams a prompt; Allow answers its permission request.
    tauri::async_runtime::block_on(async {
        let dir = agy_dir("allow");
        let spec = agy_fixture(&dir, "allow");
        assert_eq!(spec.args, ["acp"]);
        assert_eq!(spec.program.file_name().unwrap(), "agy");
        let (runner, session, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = dir.to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.execute(session, &task, &cwd, control, stop, spec, Duration::from_secs(5)).await });
        let events = wait_for(&runner.store, session, "permission_request", 1).await;
        let request = events.iter().find(|event| event.kind == "permission_request").unwrap();
        assert_eq!(request.payload["can_allow"], true);
        assert_eq!(request.payload["allow_always"], false);
        runner.respond(session, "task", request.payload["request_id"].as_str().unwrap(), "allow").unwrap();
        let events = wait_for(&runner.store, session, "permission_resolved", 1).await;
        assert!(events.iter().any(|event| event.kind == "permission_resolved" && event.payload["decision"] == "allow"));
        tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                if runner.store.events(session, 0, 1000).unwrap().iter().any(|event| event.kind == "task_state" && event.payload["status"] == "review") { break; }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        }).await.expect("agy did not reach end_turn");
        runner.stop(session, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
        let _ = std::fs::remove_dir_all(&dir);
    });
}

#[test]
fn agy_stop_cancels_the_running_turn() {
    // [ADR-0045.D2] Stop on agy yields cancelled while a permission request is pending.
    tauri::async_runtime::block_on(async {
        let dir = agy_dir("stop");
        let spec = agy_fixture(&dir, "stop");
        let (runner, session, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = dir.to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.execute(session, &task, &cwd, control, stop, spec, Duration::from_secs(5)).await });
        wait_for(&runner.store, session, "permission_request", 1).await;
        runner.stop(session, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
        let _ = std::fs::remove_dir_all(&dir);
    });
}

#[test]
fn signed_out_agy_run_fails_with_authentication_required() {
    // [ADR-0045.D3] A signed-out agy reports agent-owned authentication, never a guessed state.
    tauri::async_runtime::block_on(async {
        let dir = agy_dir("auth");
        let spec = agy_fixture(&dir, "auth_required");
        let (runner, session, control, stop, task) = setup();
        let cwd = dir.to_string_lossy().into_owned();
        assert_eq!(runner.execute(session, &task, &cwd, control, stop, spec, Duration::from_secs(5)).await.unwrap(), ("failed", Some("authentication_required".to_string())));
        let _ = std::fs::remove_dir_all(&dir);
    });
}

#[test]
fn startup_recovery_marks_an_adopted_agy_task_interrupted() {
    // [ADR-0045.D1] An agy task left running by a crash is not recovered as running.
    let (runner, session_id, _, _, mut task) = setup();
    runner.registry.lock().unwrap().running.clear();
    task.harness = "agy".into();
    session::propose(&runner.store, session_id, vec![task]).unwrap();
    session::approve(&runner.store, session_id, 1).unwrap();
    session::transition(&runner.store, session_id, "task", "running").unwrap();
    runner.recover().unwrap();
    assert_eq!(runner.plan(session_id).unwrap().unwrap().tasks[0].status, "failed");
    let events = runner.store.events(session_id, 0, 100).unwrap();
    assert!(events.iter().any(|event| event.kind == "task_state" && event.payload["reason"] == "interrupted"));
}

#[test]
#[ignore]
fn real_agent_omp_smoke() {
    // [ADR-0017.D1] Exercise the command's scheduler with an opt-in real ACP agent.
    if std::env::var("BENTOBOX_REAL_ACP").as_deref() != Ok("omp") { return; }
    tauri::async_runtime::block_on(async {
        let unique = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let root = std::env::temp_dir().join(format!("bentobox-real-acp-{unique}"));
        let repo = root.join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        for args in [vec!["init", "-q"], vec!["config", "user.email", "test@example.invalid"], vec!["config", "user.name", "Test"], vec!["commit", "--allow-empty", "-qm", "initial"]] {
            assert!(std::process::Command::new("git").args(args).current_dir(&repo).status().unwrap().success());
        }
        let store = Store::open(root.join("store.sqlite")).unwrap();
        let session_id = store.create_session("active").unwrap();
        store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.to_string_lossy().to_string(), session_id]).unwrap();
        let runner = Runner::with_emitter(store.clone(), Arc::new(|_, _| {}));
        let task = PlanTask { id: "task-1".into(), title: "Reply with OK without making changes".into(), team: "".into(), pinned: false, prompt: None, base_branch: None, start_commit: None, harness: "omp".into(), model: None, effort: None, worktree: true, files: vec![], dependencies: vec![], estimated_tokens: None, status: "queued".into() };
        let plan = session::propose(&store, session_id, vec![task]).unwrap();
        session::approve(&store, session_id, plan.revision).unwrap();
        assert_eq!(runner.start(session_id).unwrap(), ["task-1"]);

        let finished = tokio::time::timeout(Duration::from_secs(120), async {
            loop {
                if runner.plan(session_id).unwrap().unwrap().tasks[0].status != "running" { break; }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        }).await.is_ok();
        if !finished {
            if let Ok(control) = runner.control(session_id, "task-1") {
                println!("120s timeout; pending permissions: {:?}", control.pending.lock().unwrap().keys().collect::<Vec<_>>());
                println!("stop result: {:?}", runner.stop(session_id, "task-1"));
            }
        }
        let reaped = tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                if runner.registry.lock().unwrap().running.is_empty() { break; }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        }).await.is_ok();
        if !reaped { runner.shutdown(); }
        let registry_empty = runner.registry.lock().unwrap().running.is_empty();
        let plan = runner.plan(session_id).unwrap().unwrap();
        println!("Final plan: status={} phase={}", plan.tasks[0].status, plan.phase);
        let mut events = Vec::new();
        loop {
            let after = events.last().map_or(0, |event: &crate::db::Event| event.id);
            let page = store.events(session_id, after, 500).unwrap();
            let count = page.len();
            events.extend(page);
            if count < 500 { break; }
        }
        println!("Events (id kind payload keys and text previews):");
        for event in &events {
            let fields = event.payload.as_object().unwrap();
            let previews: Vec<_> = fields.iter().filter_map(|(key, value)| value.as_str().map(|text| format!("{key}={:?}", text.chars().take(120).collect::<String>()))).collect();
            println!("{} {} keys={:?} {}", event.id, event.kind, fields.keys().collect::<Vec<_>>(), previews.join(" "));
            if event.kind == "permission_request" || event.kind == "permission_resolved" || event.kind == "session_usage" { println!("  {}: {}", event.kind, event.payload); }
        }
        if !events.iter().any(|event| event.kind == "permission_request") { println!("Permission requests: none"); }
        if !events.iter().any(|event| event.kind == "session_usage") { println!("Token usage: not reported"); }
        let handoff = events.iter().position(|event| event.kind == "handoff");
        let running = events.iter().position(|event| event.kind == "task_state" && event.payload["status"] == "running");
        let review = events.iter().position(|event| event.kind == "task_state" && event.payload["status"] == "review");
        let worktree = handoff.and_then(|index| events[index].payload["handoff"]["worktree_path"].as_str());
        if let Some(path) = worktree {
            println!("Worktree {path} directory listing:");
            match std::fs::read_dir(path) {
                Ok(entries) => for entry in entries { println!("  {}", entry.unwrap().file_name().to_string_lossy()); },
                Err(error) => println!("  listing failed: {error}"),
            }
            let output = std::process::Command::new("git").args(["status", "--short"]).current_dir(path).output().unwrap();
            println!("git status --short (exit {}):\n{}{}", output.status, String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
        } else { println!("Worktree unavailable; no handoff was recorded"); }
        drop(runner);
        drop(store);
        std::fs::remove_dir_all(&root).unwrap();

        assert!(finished, "agent did not finish within 120 seconds");
        assert!(reaped && registry_empty, "runner registry did not empty after completion");
        assert_eq!(plan.tasks[0].status, "review");
        assert_eq!(plan.phase, "Build");
        assert!(events.iter().all(|event| event.payload["plan_task_id"] == "task-1"));
        assert!(events.iter().all(|event| !event.payload.to_string().contains("None")));
        assert!(events.iter().filter(|event| event.kind == "session_usage").all(|event| event.payload["input_tokens"].as_u64().unwrap_or(0) + event.payload["output_tokens"].as_u64().unwrap_or(0) > 0));
        let handoff = handoff.expect("missing handoff");
        assert!(events[handoff].payload["handoff"]["worktree_path"].as_str().is_some_and(|path| !path.is_empty()));
        assert!(events[handoff].payload["branch"].as_str().is_some_and(|branch| !branch.is_empty()));
        assert!(running.expect("missing running event") < handoff && handoff < review.expect("missing review event"), "expected running, handoff, review in order");
    });
}

#[test]
fn runner_send_waits_for_the_current_prompt() {
    // [ADR-0018.D2] Messages sent during a turn are queued and sent when the turn ends.
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        session::propose(&runner.store, session_id, vec![task.clone()]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        session::transition(&runner.store, session_id, "task", "running").unwrap();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.execute(session_id, &task, &cwd, control, stop, launch("steer"), Duration::from_secs(5)).await });
        let events = wait_for(&runner.store, session_id, "permission_request", 1).await;
        let id = events.iter().find(|event| event.kind == "permission_request").unwrap().payload["request_id"].as_str().unwrap();
        runner.send(session_id, "task", "Continue carefully".into()).unwrap();
        runner.respond(session_id, "task", id, "allow").unwrap();
        let events = wait_for(&runner.store, session_id, "agent_message", 2).await;
        let user_msg = events.iter().find(|event| event.kind == "user_message" && event.payload["text"] == "Continue carefully").unwrap();
        let queued = events.iter().find(|event| event.kind == "queued_message" && event.payload["text"] == "Continue carefully").unwrap();
        assert_ne!(queued.payload["synthetic"], true); // [ADR-0044.D1]
        assert_ne!(user_msg.payload["synthetic"], true);
        assert_eq!(user_msg.payload["plan_task_id"], "task");
        assert!(events.iter().any(|event| event.kind == "agent_message" && event.payload["text"].as_str().is_some_and(|text| text.ends_with("Continue carefully"))));
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

#[test]
fn stop_after_prompt_publication_keeps_message_delivered() { // [ADR-0026.D1]
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, control, stop, task) = setup();
        runner.launch = Arc::new(|_| Some(launch("steer")));
        session::propose(&runner.store, session_id, vec![task.clone()]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        session::transition(&runner.store, session_id, "task", "running").unwrap();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.run_task(session_id, task, cwd, control, stop).await });
        let events = wait_for(&runner.store, session_id, "permission_request", 1).await;
        let request_id = events.iter().find(|event| event.kind == "permission_request").unwrap().payload["request_id"].as_str().unwrap();
        runner.send(session_id, "task", "published prompt".into()).unwrap();
        let queued = runner.store.events(session_id, 0, 100).unwrap();
        let message_id = queued.iter().find(|event| event.kind == "queued_message" && event.payload["text"] == "published prompt").unwrap().payload["message_id"].as_str().unwrap().to_owned();
        runner.respond(session_id, "task", request_id, "allow").unwrap();
        let events = wait_for(&runner.store, session_id, "agent_message", 2).await;
        assert!(events.iter().any(|event| event.kind == "agent_message" && event.payload["text"].as_str().is_some_and(|text| text.ends_with("published prompt"))));
        runner.stop(session_id, "task").unwrap();
        tokio::time::timeout(Duration::from_secs(5), handle).await.unwrap().unwrap();
        let events = runner.store.events(session_id, 0, 100).unwrap();
        assert_eq!(events.iter().filter(|event| event.kind == "user_message" && event.payload["message_id"] == message_id).count(), 1);
        assert!(!events.iter().any(|event| event.kind == "undelivered_message" && event.payload["message_id"] == message_id));
    });
}

#[cfg(unix)]
#[test]
fn slow_harness_probe_does_not_block_async_worker() { // [ADR-0026.D1]
    use std::os::unix::fs::PermissionsExt;
    let dir = std::env::temp_dir().join(format!("bentobox-slow-probe-{}-{:?}", std::process::id(), std::thread::current().id()));
    std::fs::create_dir_all(&dir).unwrap();
    let executable = dir.join("omp");
    std::fs::write(&executable, "#!/bin/sh\nsleep 1\necho 'omp 1.0'\n").unwrap();
    std::fs::set_permissions(&executable, std::fs::Permissions::from_mode(0o755)).unwrap();
    let (runner, session_id, control, stop, mut task) = setup();
    task.harness = "omp".into();
    runner.store.connection().unwrap().execute("INSERT INTO harness_paths (harness_id, kind, path) VALUES ('omp', 'executable', ?1)", [executable.to_str().unwrap()]).unwrap();
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    runtime.block_on(async {
        let started = std::time::Instant::now();
        let run = runner.execute(session_id, &task, dir.to_str().unwrap(), control.clone(), stop, launch("stop"), Duration::from_secs(5));
        let tick = async {
            tokio::time::sleep(Duration::from_millis(50)).await;
            let elapsed = started.elapsed();
            Runner::stop_control(&control).unwrap();
            elapsed
        };
        let (_, elapsed) = tokio::join!(run, tick);
        assert!(elapsed < Duration::from_millis(500), "runtime blocked for {elapsed:?}");
    });
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn stopping_cancels_the_background_title_session() { // [ADR-0026.D1]
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, _, _, task) = setup();
        runner.registry.lock().unwrap().running.clear();
        runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id]).unwrap();
        let marker = std::env::temp_dir().join(format!("bentobox-title-cancel-{}-{:?}", std::process::id(), std::thread::current().id()));
        let marker_path = marker.to_string_lossy().into_owned();
        runner.launch = Arc::new(move |_| { let mut spec = launch("title_cancel"); spec.args.push(marker_path.clone()); Some(spec) });
        session::propose(&runner.store, session_id, vec![task]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        runner.start(session_id).unwrap();
        tokio::time::timeout(Duration::from_secs(5), async { while std::fs::read_to_string(&marker).ok().as_deref() != Some("started") { tokio::time::sleep(Duration::from_millis(10)).await; } }).await.unwrap();
        runner.stop(session_id, "task").unwrap();
        tokio::time::timeout(Duration::from_secs(5), async { while std::fs::read_to_string(&marker).ok().as_deref() != Some("cancelled") { tokio::time::sleep(Duration::from_millis(10)).await; } }).await.unwrap();
        std::fs::remove_file(marker).unwrap();
        runner.shutdown();
    });
}

#[test]
fn queued_steer_is_not_logged_before_dispatch() { // [ADR-0026.D1]
    let (runner, session_id, control, _, task) = setup();
    session::propose(&runner.store, session_id, vec![task]).unwrap();
    session::approve(&runner.store, session_id, 1).unwrap();
    session::transition(&runner.store, session_id, "task", "running").unwrap();
    runner.send(session_id, "task", "not dispatched".into()).unwrap();
    assert_eq!(control.send_queue.lock().unwrap().messages.len(), 1);
    assert!(!runner.store.events(session_id, 0, 100).unwrap().iter().any(|event| event.kind == "user_message" && event.payload["text"] == "not dispatched"));
}

#[test]
fn accepted_steer_is_durable_and_late_send_is_rejected() { // [ADR-0026.D1]
    let (runner, session_id, control, _, task) = setup();
    session::propose(&runner.store, session_id, vec![task]).unwrap();
    session::approve(&runner.store, session_id, 1).unwrap();
    session::transition(&runner.store, session_id, "task", "running").unwrap();
    runner.send(session_id, "task", "survive abort".into()).unwrap();
    let events = runner.store.events(session_id, 0, 100).unwrap();
    assert!(events.iter().any(|event| event.kind == "queued_message" && event.payload["text"] == "survive abort"));
    Runner::stop_control(&control).unwrap();
    assert!(runner.send(session_id, "task", "too late".into()).is_err());
    assert!(!runner.store.events(session_id, 0, 100).unwrap().iter().any(|event| event.payload["text"] == "too late"));
}

#[test]
fn queued_messages_survive_shutdown_abort() { // [ADR-0026.D1]
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, control, stop, task) = setup();
        runner.launch = Arc::new(|_| Some(launch("stubborn")));
        session::propose(&runner.store, session_id, vec![task.clone()]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        session::transition(&runner.store, session_id, "task", "running").unwrap();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let task_clone = task.clone();
        let control_clone = control.clone();
        let handle = tauri::async_runtime::spawn(async move {
            worker.run_task(session_id, task_clone, cwd, control_clone, stop).await;
        });
        *control.abort.lock().unwrap() = Some(handle.inner().abort_handle());
        wait_for(&runner.store, session_id, "permission_request", 1).await;
        runner.send(session_id, "task", "abort message".into()).unwrap();
        let events_before = runner.store.events(session_id, 0, 100).unwrap();
        assert!(events_before.iter().any(|e| e.kind == "queued_message" && e.payload["text"] == "abort message"));
        runner.shutdown();
        let events_after = runner.store.events(session_id, 0, 100).unwrap();
        assert!(events_after.iter().any(|e| e.kind == "undelivered_message" && e.payload["text"] == "abort message"));
    });
}

#[test]
fn session_controls_stop_on_unreadable_plan() { // [ADR-0026.D1]
    for accept in [false, true] {
        let (runner, session_id, control, _, task) = setup();
        session::propose(&runner.store, session_id, vec![task]).unwrap();
        runner.store.connection().unwrap().execute("UPDATE session_plans SET plan = 'not json' WHERE session_id = ?1", [session_id]).unwrap();
        assert!(if accept { runner.accept_session(session_id) } else { runner.cancel_session(session_id) }.is_err());
        assert!(*control.stop.borrow());
        assert!(control.preserve_worktree.load(Ordering::Relaxed));
    }
}

#[test]
fn session_controls_do_not_stop_on_rejected_validation() { // [ADR-0026.D1]
    let (runner, session_id, control, _, task) = setup();
    session::propose(&runner.store, session_id, vec![task]).unwrap();
    session::approve(&runner.store, session_id, 1).unwrap();
    assert!(runner.accept_session(session_id).is_err());
    assert!(!*control.stop.borrow());
    runner.store.connection().unwrap().execute("UPDATE session_plans SET plan = json_set(plan, '$.approved', json('false')) WHERE session_id = ?1", [session_id]).unwrap();
    assert!(runner.cancel_session(session_id).is_err());
    assert!(!*control.stop.borrow());
}


#[test]
fn stop_before_prompt_dispatch_leaves_message_undelivered() { // [ADR-0026.D1]
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, control, stop, task) = setup();
        runner.launch = Arc::new(|_| Some(launch("steer")));
        session::propose(&runner.store, session_id, vec![task.clone()]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        session::transition(&runner.store, session_id, "task", "running").unwrap();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.run_task(session_id, task, cwd, control, stop).await });
        wait_for(&runner.store, session_id, "permission_request", 1).await;
        runner.send(session_id, "task", "late prompt".into()).unwrap();
        runner.stop(session_id, "task").unwrap();
        handle.await.unwrap();
        let events = runner.store.events(session_id, 0, 100).unwrap();
        assert!(!events.iter().any(|e| e.kind == "user_message" && e.payload["text"] == "late prompt"));
        assert!(events.iter().any(|e| e.kind == "undelivered_message" && e.payload["text"] == "late prompt"));
    });
}

#[test]
fn stop_after_dequeue_before_dispatch_reports_undelivered() { // [ADR-0026.D1]
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, control, stop, task) = setup();
        runner.launch = Arc::new(|_| Some(launch("steer")));
        session::propose(&runner.store, session_id, vec![task.clone()]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        session::transition(&runner.store, session_id, "task", "running").unwrap();
        let (ready_tx, ready_rx) = std::sync::mpsc::channel();
        let (resume_tx, resume_rx) = std::sync::mpsc::channel();
        *control.dequeue_hook.lock().unwrap() = Some((ready_tx, resume_rx));
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.run_task(session_id, task, cwd, control, stop).await });
        let events = wait_for(&runner.store, session_id, "permission_request", 1).await;
        let id = events.iter().find(|event| event.kind == "permission_request").unwrap().payload["request_id"].as_str().unwrap();
        runner.send(session_id, "task", "dequeued prompt".into()).unwrap();
        runner.respond(session_id, "task", id, "allow").unwrap();
        tokio::task::spawn_blocking(move || ready_rx.recv_timeout(Duration::from_secs(5)).unwrap()).await.unwrap();
        runner.stop(session_id, "task").unwrap();
        resume_tx.send(()).unwrap();
        tokio::time::timeout(Duration::from_secs(5), handle).await.unwrap().unwrap();
        let events = runner.store.events(session_id, 0, 100).unwrap();
        assert!(!events.iter().any(|e| e.kind == "user_message" && e.payload["text"] == "dequeued prompt"));
        assert!(events.iter().any(|e| e.kind == "undelivered_message" && e.payload["text"] == "dequeued prompt"));
    });
}

#[test]
fn review_send_surfaces_append_and_rollback_failures() { // [ADR-0026.D1]
    for fail_rollback in [false, true] {
        let (runner, session_id, _, _, task) = setup();
        session::propose(&runner.store, session_id, vec![task]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        session::transition(&runner.store, session_id, "task", "running").unwrap();
        session::transition(&runner.store, session_id, "task", "review").unwrap();
        let conn = runner.store.connection().unwrap();
        if fail_rollback {
            conn.execute_batch("CREATE TRIGGER break_rollback AFTER INSERT ON events WHEN NEW.kind = 'task_state' AND json_extract(NEW.payload, '$.status') = 'running' BEGIN UPDATE session_plans SET plan = json_set(plan, '$.approved', json('false')) WHERE session_id = NEW.session_id; END;").unwrap();
        }
        conn.execute_batch("CREATE TRIGGER reject_queue BEFORE INSERT ON events WHEN NEW.kind = 'queued_message' BEGIN SELECT RAISE(FAIL, 'queue rejected'); END;").unwrap();
        drop(conn);
        let error = runner.send(session_id, "task", "retry".into()).unwrap_err();
        assert!(error.contains("queue rejected"));
        if fail_rollback { assert!(error.contains("rollback failed")); }
        else { assert_eq!(runner.plan(session_id).unwrap().unwrap().tasks[0].status, "review"); }
    }
}

#[test]
fn accept_gate_rejects_after_review_send_without_stopping() { // [ADR-0026.D1]
    let (runner, session_id, control, _, task) = setup();
    session::propose(&runner.store, session_id, vec![task]).unwrap();
    session::approve(&runner.store, session_id, 1).unwrap();
    session::transition(&runner.store, session_id, "task", "running").unwrap();
    session::transition(&runner.store, session_id, "task", "review").unwrap();
    runner.store.connection().unwrap().execute("UPDATE session_plans SET plan = json_set(plan, '$.phase', 'Review') WHERE session_id = ?1", [session_id]).unwrap();
    runner.send(session_id, "task", "continue".into()).unwrap();
    assert!(runner.accept_session(session_id).is_err());
    assert!(!*control.stop.borrow());
    assert_eq!(runner.plan(session_id).unwrap().unwrap().phase, "Build");
}

#[test]
fn schedule_ignores_sessions_removed_from_registry() { // [ADR-0026.D1]
    let (runner, session_id, _, _, task) = setup();
    session::propose(&runner.store, session_id, vec![task]).unwrap();
    session::approve(&runner.store, session_id, 1).unwrap();
    runner.registry.lock().unwrap().sessions.remove(&session_id);
    let started = runner.schedule(session_id).unwrap();
    assert!(started.is_empty());
}

#[test]
fn send_in_review_does_not_stick_in_running_if_revision_mismatches() { // [ADR-0026.D1]
    let (runner, session_id, _, _, task) = setup();
    session::propose(&runner.store, session_id, vec![task.clone()]).unwrap();
    session::approve(&runner.store, session_id, 1).unwrap();
    session::transition(&runner.store, session_id, "task", "running").unwrap();
    session::transition(&runner.store, session_id, "task", "review").unwrap();
    let (stop, _) = watch::channel(false);
    let mismatched = Arc::new(TaskControl {
        events: Arc::new(Mutex::new(EventWriter::new(runner.store.clone(), session_id, "task".into(), runner.emit.clone()))),
        pending: Mutex::new(HashMap::new()),
        active_session: Mutex::new(None),
        send_queue: Mutex::new(SendQueue { messages: VecDeque::new(), closed: false }),
        turn_started: Mutex::new(Some(std::time::Instant::now())),
        prompt_notify: Arc::new(tokio::sync::Notify::new()),
        abort: Mutex::new(None),
        preserve_worktree: AtomicBool::new(false),
        keep_worktree: AtomicBool::new(false),
        dequeue_hook: Mutex::new(None),
        revision: 999,
        stop,
    });
    runner.registry.lock().unwrap().running.insert((session_id, "task".into()), mismatched);
    assert!(runner.send(session_id, "task", "hello".into()).is_err());
    let plan = runner.plan(session_id).unwrap().unwrap();
    assert_eq!(plan.tasks[0].status, "review");
    let events = runner.store.events(session_id, 0, 100).unwrap();
    assert!(!events.iter().any(|e| e.kind == "queued_message" && e.payload["text"] == "hello"));
}

#[test]
fn stop_preserves_worktree_on_unreadable_plan() { // [ADR-0026.D1]
    let (runner, session_id, control, _, task) = setup();
    control.preserve_worktree.store(false, Ordering::Relaxed);
    runner.store.connection().unwrap().execute("UPDATE session_plans SET plan = 'corrupt' WHERE session_id = ?1", [session_id]).unwrap();
    runner.stop(session_id, &task.id).unwrap();
    assert!(control.preserve_worktree.load(Ordering::Relaxed));
}

#[test]
fn stopped_turn_reports_each_undelivered_steer() { // [ADR-0026.D1]
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, control, stop, task) = setup();
        runner.launch = Arc::new(|_| Some(launch("stop")));
        session::propose(&runner.store, session_id, vec![task.clone()]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        session::transition(&runner.store, session_id, "task", "running").unwrap();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.run_task(session_id, task, cwd, control, stop).await });
        wait_for(&runner.store, session_id, "permission_request", 1).await;
        runner.send(session_id, "task", "first queued message".into()).unwrap();
        runner.send(session_id, "task", "second queued message".into()).unwrap();
        runner.stop(session_id, "task").unwrap();
        handle.await.unwrap();
        let events = runner.store.events(session_id, 0, 100).unwrap();
        let texts: Vec<_> = events.iter().filter(|event| event.kind == "undelivered_message").map(|event| event.payload["text"].as_str().unwrap()).collect();
        assert_eq!(texts, ["first queued message", "second queued message"]);
    });
}

#[test]
fn stop_still_stops_task_when_plan_cannot_be_read() { // [ADR-0026.D1]
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, control, stop, task) = setup();
        runner.launch = Arc::new(|_| Some(launch("stop")));
        session::propose(&runner.store, session_id, vec![task.clone()]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        session::transition(&runner.store, session_id, "task", "running").unwrap();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.run_task(session_id, task, cwd, control, stop).await });
        wait_for(&runner.store, session_id, "permission_request", 1).await;
        runner.store.connection().unwrap().execute("UPDATE session_plans SET plan = 'not json' WHERE session_id = ?1", [session_id]).unwrap();
        runner.stop(session_id, "task").unwrap();
        tokio::time::timeout(Duration::from_secs(5), handle).await.expect("stop must end the task even when the plan is unreadable").unwrap();
    });
}

#[test]
fn cancel_preserves_ambiguous_worktrees_and_reports_why() { // [ADR-0026.D1]
    let root = std::env::temp_dir().join(format!("bentobox-cleanup-error-{}-{:?}", std::process::id(), std::thread::current().id()));
    std::fs::create_dir_all(&root).unwrap();
    let repo = root.join("repo");
    std::fs::create_dir(&repo).unwrap();
    for args in [vec!["init", "-q"], vec!["config", "user.email", "test@example.invalid"], vec!["config", "user.name", "Test"], vec!["commit", "--allow-empty", "-qm", "initial"]] {
        assert!(std::process::Command::new("git").args(args).current_dir(&repo).status().unwrap().success());
    }
    let dirty = workspace::create(&repo, "dirty", "HEAD", true).unwrap().unwrap().worktree.path;
    let clean = workspace::create(&repo, "clean", "HEAD", true).unwrap().unwrap().worktree.path;
    std::fs::write(PathBuf::from(&dirty).join("work.txt"), "preserve").unwrap();
    std::fs::write(root.join("worktree-backups"), "not a directory").unwrap();
    let store = Store::open(root.join("db.sqlite")).unwrap();
    let session_id = store.create_session("active").unwrap();
    store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.to_string_lossy().to_string(), session_id]).unwrap();
    let runner = Runner::with_emitter(store.clone(), Arc::new(|_, _| {}));
    let (_, _, _, _, mut first) = setup();
    first.id = "dirty".into(); first.worktree = true;
    let mut second = first.clone(); second.id = "clean".into();
    session::propose(&store, session_id, vec![first, second]).unwrap();
    session::approve(&store, session_id, 1).unwrap();
    assert_eq!(runner.cancel_session(session_id).unwrap().phase, "Cancelled");
    assert!(PathBuf::from(dirty).exists());
    assert!(PathBuf::from(clean).exists());
    let events = store.events(session_id, 0, 100).unwrap();
    assert!(events.iter().any(|event| event.kind == "agent_log" && event.payload["text"].as_str().is_some_and(|text| text.contains("Worktree cleanup failed"))));
    drop(runner); drop(store);
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn accepting_plan_remains_closed_when_worktree_backup_fails() { // [ADR-0026.D1]
    let root = std::env::temp_dir().join(format!("bentobox-accept-error-{}-{:?}", std::process::id(), std::thread::current().id()));
    std::fs::create_dir_all(&root).unwrap();
    let repo = root.join("repo"); std::fs::create_dir(&repo).unwrap();
    for args in [vec!["init", "-q"], vec!["config", "user.email", "test@example.invalid"], vec!["config", "user.name", "Test"], vec!["commit", "--allow-empty", "-qm", "initial"]] {
        assert!(std::process::Command::new("git").args(args).current_dir(&repo).status().unwrap().success());
    }
    let worktree = workspace::create(&repo, "task", "HEAD", true).unwrap().unwrap().worktree.path;
    std::fs::write(PathBuf::from(&worktree).join("work.txt"), "preserve").unwrap();
    std::fs::write(root.join("worktree-backups"), "not a directory").unwrap();
    let store = Store::open(root.join("db.sqlite")).unwrap();
    let session_id = store.create_session("active").unwrap();
    store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.to_string_lossy().to_string(), session_id]).unwrap();
    let runner = Runner::with_emitter(store.clone(), Arc::new(|_, _| {}));
    let (_, _, _, _, mut task) = setup(); task.worktree = true;
    session::propose(&store, session_id, vec![task]).unwrap();
    session::approve(&store, session_id, 1).unwrap();
    for state in ["running", "review", "completed"] { session::transition(&store, session_id, "task", state).unwrap(); }
    assert_eq!(runner.accept_session(session_id).unwrap().phase, "Closed");
    assert!(PathBuf::from(worktree).exists());
    assert!(store.events(session_id, 0, 100).unwrap().iter().any(|event| event.kind == "agent_log" && event.payload["level"] == "error"));
    drop(runner); drop(store); std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn harness_override_read_failure_is_logged() { // [ADR-0026.D1]
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        runner.store.connection().unwrap().execute("DROP TABLE harness_paths", []).unwrap();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.execute(session_id, &task, &cwd, control, stop, launch("stop"), Duration::from_secs(5)).await });
        let events = wait_for(&runner.store, session_id, "agent_log", 1).await;
        assert!(events.iter().any(|event| event.kind == "agent_log" && event.payload["text"].as_str().is_some_and(|text| text.contains("failed to read harness overrides"))));
        runner.stop(session_id, "task").unwrap();
        handle.await.unwrap().unwrap();
    });
}

#[test]
fn stopping_and_cancelling_preserve_the_worktree() { // [ADR-0035.D4]
    tauri::async_runtime::block_on(async {
        let root = std::env::temp_dir().join(format!("bentobox-cancel-{}-{:?}", std::process::id(), std::thread::current().id()));
        std::fs::create_dir_all(&root).unwrap();
        let repo = root.join("repo");
        std::fs::create_dir(&repo).unwrap();
        for args in [vec!["init", "-q"], vec!["config", "user.email", "test@example.invalid"], vec!["config", "user.name", "Test"], vec!["commit", "--allow-empty", "-qm", "initial"]] {
            assert!(std::process::Command::new("git").args(args).current_dir(&repo).status().unwrap().success());
        }
        let store = Store::open(root.join("db.sqlite")).unwrap();
        let session_id = store.create_session("active").unwrap();
        store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.to_string_lossy().to_string(), session_id]).unwrap();
        let mut runner = Runner::with_emitter(store.clone(), Arc::new(|_, _| {}));
        runner.launch = Arc::new(|_| Some(launch("stop")));
        let (_, _, _, _, mut task) = setup();
        task.worktree = true;
        session::propose(&store, session_id, vec![task]).unwrap();
        session::approve(&store, session_id, 1).unwrap();
        runner.start(session_id).unwrap();
        let events = wait_for(&store, session_id, "permission_request", 1).await;
        let path = PathBuf::from(events.iter().find(|event| event.kind == "handoff").unwrap().payload["handoff"]["worktree_path"].as_str().unwrap());
        std::fs::write(path.join("work.txt"), "uncommitted agent work").unwrap();
        runner.stop(session_id, "task").unwrap();
        tokio::time::timeout(Duration::from_secs(5), async { while runner.running_count().unwrap() != 0 { tokio::time::sleep(Duration::from_millis(10)).await; } }).await.unwrap();
        // Stop keeps committed and uncommitted work in place so it can still be opened in the editor.
        assert_eq!(std::fs::read_to_string(path.join("work.txt")).unwrap(), "uncommitted agent work");
        assert!(std::process::Command::new("git").args(["show-ref", "--verify", "--quiet", "refs/heads/bentobox/task"]).current_dir(&repo).status().unwrap().success());
        // A stopped child may have left other processes behind, so cancellation preserves the worktree.
        runner.cancel_session(session_id).unwrap();
        assert_eq!(std::fs::read_to_string(path.join("work.txt")).unwrap(), "uncommitted agent work");
        assert!(std::process::Command::new("git").args(["show-ref", "--verify", "--quiet", "refs/heads/bentobox/task"]).current_dir(&repo).status().unwrap().success());
        drop(runner);
        drop(store);
        std::fs::remove_dir_all(root).unwrap();
    });
}

#[test]
fn cancelling_running_task_preserves_its_worktree() { // [ADR-0035.D4]
    tauri::async_runtime::block_on(async {
        let root = std::env::temp_dir().join(format!("bentobox-cancel-live-{}", uuid::Uuid::new_v4()));
        let repo = root.join("repo"); std::fs::create_dir_all(&repo).unwrap();
        for args in [vec!["init", "-q"], vec!["config", "user.email", "test@example.invalid"], vec!["config", "user.name", "Test"], vec!["commit", "--allow-empty", "-qm", "initial"]] {
            assert!(std::process::Command::new("git").args(args).current_dir(&repo).status().unwrap().success());
        }
        let store = Store::open(root.join("db.sqlite")).unwrap();
        let session_id = store.create_session("active").unwrap();
        store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.to_string_lossy().to_string(), session_id]).unwrap();
        let mut runner = Runner::with_emitter(store.clone(), Arc::new(|_, _| {}));
        runner.launch = Arc::new(|_| Some(launch("stop")));
        let (_, _, _, _, mut task) = setup(); task.worktree = true;
        session::propose(&store, session_id, vec![task]).unwrap();
        session::approve(&store, session_id, 1).unwrap();
        runner.start(session_id).unwrap();
        let events = wait_for(&store, session_id, "permission_request", 1).await;
        let path = PathBuf::from(events.iter().find(|event| event.kind == "handoff").unwrap().payload["handoff"]["worktree_path"].as_str().unwrap());
        std::fs::write(path.join("work.txt"), "uncommitted agent work").unwrap();
        let notices = store.events(session_id, 0, 1000).unwrap().iter().filter(|event| event.kind == "team_runtime_changed").count();
        runner.cancel_session(session_id).unwrap();
        tokio::time::timeout(Duration::from_secs(5), async { while runner.running_count().unwrap() != 0 { tokio::time::sleep(Duration::from_millis(10)).await; } }).await.unwrap();
        wait_for(&store, session_id, "team_runtime_changed", notices + 2).await;
        assert_eq!(std::fs::read_to_string(path.join("work.txt")).unwrap(), "uncommitted agent work");
        drop(runner); drop(store); std::fs::remove_dir_all(root).unwrap();
    });
}

#[test]
fn closing_session_stops_review_agent_before_worktree_cleanup() { // [ADR-0026.D1]
    tauri::async_runtime::block_on(async {
        let root = std::env::temp_dir().join(format!("bentobox-close-{}-{:?}", std::process::id(), std::thread::current().id()));
        std::fs::create_dir_all(&root).unwrap();
        let repo = root.join("repo");
        std::fs::create_dir(&repo).unwrap();
        for args in [vec!["init", "-q"], vec!["config", "user.email", "test@example.invalid"], vec!["config", "user.name", "Test"], vec!["commit", "--allow-empty", "-qm", "initial"]] {
            assert!(std::process::Command::new("git").args(args).current_dir(&repo).status().unwrap().success());
        }
        let store = Store::open(root.join("db.sqlite")).unwrap();
        let session_id = store.create_session("active").unwrap();
        store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.to_string_lossy().to_string(), session_id]).unwrap();
        let mut runner = Runner::with_emitter(store.clone(), Arc::new(|_, _| {}));
        runner.launch = Arc::new(|_| Some(launch("multi_turn")));
        let (_, _, _, _, mut task) = setup();
        task.worktree = true;
        session::propose(&store, session_id, vec![task]).unwrap();
        session::approve(&store, session_id, 1).unwrap();
        runner.start(session_id).unwrap();
        tokio::time::timeout(Duration::from_secs(5), async { while runner.plan(session_id).unwrap().unwrap().tasks[0].status != "review" { tokio::time::sleep(Duration::from_millis(10)).await; } }).await.unwrap();
        let events = store.events(session_id, 0, 100).unwrap();
        let path = events.iter().find(|event| event.kind == "handoff").unwrap().payload["handoff"]["worktree_path"].as_str().unwrap().to_owned();
        session::transition(&store, session_id, "task", "completed").unwrap();
        runner.accept_session(session_id).unwrap();
        tokio::time::timeout(Duration::from_secs(5), async { while runner.running_count().unwrap() != 0 { tokio::time::sleep(Duration::from_millis(10)).await; } }).await.unwrap();
        assert!(PathBuf::from(path).exists());
        drop(runner);
        drop(store);
        std::fs::remove_dir_all(root).unwrap();
    });
}

#[test]
fn worktree_cwd_and_prompt_are_the_agent_received_values() {
    // [ADR-0017.D1] The worktree is absolute and the handoff omits empty sections.
    tauri::async_runtime::block_on(async {
        let unique = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let root = std::env::temp_dir().join(format!("bentobox-runner-{unique}"));
        std::fs::create_dir_all(&root).unwrap();
        for args in [vec!["init", "-q"], vec!["config", "user.email", "test@example.invalid"], vec!["config", "user.name", "Test"], vec!["commit", "--allow-empty", "-qm", "initial"]] {
            assert!(std::process::Command::new("git").args(args).current_dir(&root).status().unwrap().success());
        }
        let (runner, session_id, control, stop, mut task) = setup();
        task.worktree = true;
        task.files = vec!["src/lib.rs".into()];
        session::propose(&runner.store, session_id, vec![task.clone()]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        let worker = runner.clone();
        let root_str = root.to_str().unwrap().to_string();
        let handle = tauri::async_runtime::spawn(async move { worker.execute(session_id, &task, &root_str, control, stop, launch("inspect"), Duration::from_secs(5)).await });
        let events = wait_for(&runner.store, session_id, "agent_message", 1).await;
        let handoff = events.iter().find(|event| event.kind == "handoff").unwrap();
        let received = events.iter().find(|event| event.kind == "agent_message").unwrap().payload["text"].as_str().unwrap();
        let received: serde_json::Value = serde_json::from_str(received).unwrap();
        assert_eq!(received["cwd"], handoff.payload["handoff"]["worktree_path"]);
        assert!(std::path::Path::new(received["cwd"].as_str().unwrap()).is_absolute());
        let prompt = received["prompt"].as_str().unwrap();
        assert!(prompt.starts_with(&format!("{LANGUAGE_INSTRUCTION}\n\nGoal: Do the task\n")));
        assert!(prompt.contains("Files:\n- src/lib.rs"));
        assert!(prompt.contains("Worktree:"));
        assert!(events.iter().all(|event| event.kind != "usage"));
        let path = handoff.payload["handoff"]["worktree_path"].as_str().unwrap();
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
        assert!(std::process::Command::new("git").args(["worktree", "remove", "--force", path]).current_dir(&root).status().unwrap().success());
        std::fs::remove_dir_all(root).unwrap();
    });
}

#[test]
fn dependencies_do_not_start_until_completed() {
    // [ADR-0017.D1] A dependent waits through the prerequisite's review state.
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, _, _, template) = setup();
        runner.registry.lock().unwrap().running.clear();
        runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id]).unwrap();
        runner.launch = Arc::new(|_| Some(launch("allow")));
        let mut first = template.clone(); first.id = "first".into();
        let mut second = template; second.id = "second".into(); second.dependencies = vec!["first".into()];
        session::propose(&runner.store, session_id, vec![first, second]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        assert_eq!(runner.start(session_id).unwrap(), ["first"]);
        let events = wait_for(&runner.store, session_id, "permission_request", 1).await;
        let id = events.iter().find(|event| event.kind == "permission_request").unwrap().payload["request_id"].as_str().unwrap();
        runner.respond(session_id, "first", id, "allow").unwrap();
        tokio::time::timeout(Duration::from_secs(5), async { loop {
            if runner.plan(session_id).unwrap().unwrap().tasks[0].status == "review" { break; }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }}).await.unwrap();
        assert_eq!(runner.plan(session_id).unwrap().unwrap().tasks[1].status, "queued");
        session::transition(&runner.store, session_id, "first", "completed").unwrap();
        assert_eq!(runner.start(session_id).unwrap(), ["second"]);
        runner.shutdown();
    });
}

#[test]
fn approved_task_runs_to_review_with_real_events_and_no_unreported_usage() {
    // [ADR-0017.D1] The scheduler and fake ACP agent complete an approved task end to end.
    // [ADR-0017.D3] Each activity remains attributed to the plan task, without invented usage.
    tauri::async_runtime::block_on(async {
        let unique = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let root = std::env::temp_dir().join(format!("bentobox-happy-{unique}"));
        std::fs::create_dir_all(&root).unwrap();
        for args in [vec!["init", "-q"], vec!["config", "user.email", "test@example.invalid"], vec!["config", "user.name", "Test"], vec!["commit", "--allow-empty", "-qm", "initial"]] {
            assert!(std::process::Command::new("git").args(args).current_dir(&root).status().unwrap().success());
        }
        let (mut runner, session_id, _, _, mut task) = setup();
        task.worktree = true;
        runner.registry.lock().unwrap().running.clear();
        runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![root.to_string_lossy().to_string(), session_id]).unwrap();
        runner.launch = Arc::new(|_| Some(launch("allow")));
        session::propose(&runner.store, session_id, vec![task]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        assert_eq!(runner.start(session_id).unwrap(), ["task"]);
        let events = wait_for(&runner.store, session_id, "permission_request", 1).await;
        let permission = events.iter().find(|event| event.kind == "permission_request").unwrap();
        assert_eq!(permission.payload["can_allow"], true);
        assert_eq!(permission.payload["can_deny"], true);
        runner.respond(session_id, "task", permission.payload["request_id"].as_str().unwrap(), "allow").unwrap();
        tokio::time::timeout(Duration::from_secs(5), async { loop {
            if runner.plan(session_id).unwrap().unwrap().tasks[0].status == "review" { break; }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }}).await.unwrap();
        wait_for(&runner.store, session_id, "task_state", 2).await;
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        assert!(events.iter().all(|event| event.task_id.is_none() && event.payload["plan_task_id"] == "task"));
        let states: Vec<_> = events.iter().filter(|event| event.kind == "task_state").map(|event| event.payload["status"].as_str().unwrap()).collect();
        assert_eq!(states, ["running", "review"]);
        let handoff = events.iter().find(|event| event.kind == "handoff").unwrap();
        let worktree = handoff.payload["handoff"]["worktree_path"].as_str().unwrap();
        assert!(std::path::Path::new(worktree).is_absolute());
        assert_eq!(handoff.payload["branch"], "bentobox/task");
        assert!(events.iter().any(|event| event.kind == "agent_thought" && event.payload["text"] == worktree));
        assert_eq!(events.iter().filter(|event| event.kind == "agent_message").count(), 1);
        assert!(events.iter().filter(|event| event.kind == "tool_call").count() >= 2);
        assert!(events.iter().any(|event| event.kind == "permission_resolved" && event.payload["decision"] == "allow"));
        assert!(!events.iter().any(|event| event.kind.contains("usage")));
        assert!(std::process::Command::new("git").args(["worktree", "remove", "--force", worktree]).current_dir(&root).status().unwrap().success());
        std::fs::remove_dir_all(root).unwrap();
    });
}

#[test]
fn unavailable_permission_options_are_not_selectable() {
    // [ADR-0017.D2] A decision not offered by the agent is rejected without resolving the request.
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.execute(session_id, &task, &cwd, control, stop, launch("deny_only"), Duration::from_secs(5)).await });
        let events = wait_for(&runner.store, session_id, "permission_request", 1).await;
        let request = events.iter().find(|event| event.kind == "permission_request").unwrap();
        assert_eq!(request.payload["can_allow"], false);
        assert_eq!(request.payload["can_deny"], true);
        let id = request.payload["request_id"].as_str().unwrap();
        assert!(runner.respond(session_id, "task", id, "allow").is_err());
        runner.respond(session_id, "task", id, "deny").unwrap();
        wait_for(&runner.store, session_id, "permission_resolved", 1).await;
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

#[test]
fn shutdown_waits_for_agent_process_to_exit() {
    // [ADR-0017.D1] App shutdown cancels active agents and leaves no child running.
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, _, _, task) = setup();
        runner.registry.lock().unwrap().running.clear();
        runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id]).unwrap();
        runner.launch = Arc::new(|_| Some(launch("stop")));
        session::propose(&runner.store, session_id, vec![task]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        assert_eq!(runner.start(session_id).unwrap(), ["task"]);
        let events = wait_for(&runner.store, session_id, "agent_thought", 1).await;
        let pid = events.iter().find(|event| event.kind == "agent_thought").unwrap().payload["text"].as_str().unwrap().to_owned();
        runner.shutdown();
        let alive = std::process::Command::new("kill").args(["-0", &pid]).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status().unwrap();
        assert!(!alive.success(), "agent process remains alive after shutdown");
        assert_eq!(runner.plan(session_id).unwrap().unwrap().tasks[0].status, "cancelled");
    });
}

#[test]
fn stop_terminates_agent_that_ignores_cancel_and_stdin_close() {
    // [ADR-0017.D2] Stop escalates after the grace period when an agent does not cooperate.
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.execute(session_id, &task, &cwd, control, stop, launch("stubborn"), Duration::from_secs(5)).await });
        let events = wait_for(&runner.store, session_id, "agent_thought", 1).await;
        let pid = events.iter().find(|event| event.kind == "agent_thought").unwrap().payload["text"].as_str().unwrap().to_owned();
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
        let alive = std::process::Command::new("kill").args(["-0", &pid]).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status().unwrap();
        assert!(!alive.success(), "noncooperative agent remains alive after Stop");
    });
}

#[test]
fn cancelling_plan_stops_its_running_agent_without_starting_queued_tasks() {
    // [ADR-0017.D2] Cancelling the plan also stops running processes and pending permissions.
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, _, _, template) = setup();
        runner.registry.lock().unwrap().running.clear();
        runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id]).unwrap();
        runner.launch = Arc::new(|_| Some(launch("stop")));
        let mut first = template.clone(); first.id = "first".into();
        let mut second = template; second.id = "second".into(); second.dependencies = vec!["first".into()];
        session::propose(&runner.store, session_id, vec![first, second]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        assert_eq!(runner.start(session_id).unwrap(), ["first"]);
        let events = wait_for(&runner.store, session_id, "agent_thought", 1).await;
        let pid = events.iter().find(|event| event.kind == "agent_thought").unwrap().payload["text"].as_str().unwrap().to_owned();
        let plan = runner.cancel_session(session_id).unwrap();
        assert_eq!(plan.phase, "Cancelled");
        assert!(!plan.approved);
        assert!(plan.tasks.iter().all(|task| task.status == "cancelled"));
        assert!(runner.start(session_id).is_err());
        tokio::time::timeout(Duration::from_secs(5), async { loop {
            if runner.registry.lock().unwrap().running.is_empty() { break; }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }}).await.unwrap();
        let alive = std::process::Command::new("kill").args(["-0", &pid]).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status().unwrap();
        assert!(!alive.success(), "agent process remains alive after plan cancellation");
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        assert!(events.iter().any(|event| event.kind == "permission_resolved" && event.payload["decision"] == "cancelled"));
        assert!(events.iter().any(|event| event.kind == "task_state" && event.payload["plan_task_id"] == "first" && event.payload["status"] == "cancelled"));
        assert!(!events.iter().any(|event| event.kind == "task_state" && event.payload["plan_task_id"] == "second" && event.payload["status"] == "running"));
    });
}

#[test]
fn stop_answers_all_pending_permissions_even_if_event_storage_fails() {
    // [ADR-0017.D2] Persistence failures must not strand later permission responders.
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, _, _) = setup();
        let (first_tx, first_rx) = oneshot::channel();
        let (second_tx, second_rx) = oneshot::channel();
        {
            let mut pending = control.pending.lock().unwrap();
            pending.insert("first".into(), PendingPermission { allow: None, deny: None, allow_always: None, tool_id: "first".into(), content: None, meta: Default::default(), answer: first_tx });
            pending.insert("second".into(), PendingPermission { allow: None, deny: None, allow_always: None, tool_id: "second".into(), content: None, meta: Default::default(), answer: second_tx });
        }
        runner.store.connection().unwrap().execute_batch("PRAGMA query_only = ON;").unwrap();
        assert!(runner.stop(session_id, "task").is_err());
        assert_eq!(first_rx.await.unwrap(), RequestPermissionOutcome::Cancelled);
        assert_eq!(second_rx.await.unwrap(), RequestPermissionOutcome::Cancelled);
    });
}

#[test]
fn unanswered_permission_does_not_leave_a_buffered_change() { // [ADR-0027.D3]
    use agent_client_protocol::v1::schema::{Diff, SessionUpdate, ToolCallContent, ToolCallId, ToolCallStatus, ToolCallUpdate, ToolCallUpdateFields};
    let (runner, session, control, _, _) = setup();
    let tool_id = events::scoped_tool_id("acp-session", "tool");
    control.events.lock().unwrap().proposed_diffs(&tool_id, &[ToolCallContent::Diff(Diff::new("file", "new\n"))]);
    let (tx, rx) = oneshot::channel();
    drop(rx);
    control.pending.lock().unwrap().insert("request".into(), PendingPermission {
        allow: Some(PermissionOptionId::new("yes")), deny: None, allow_always: None, tool_id, content: None, meta: Default::default(), answer: tx,
    });
    assert_eq!(runner.respond(session, "task", "request", "allow").unwrap_err(), "agent no longer awaits permission");
    let mut fields = ToolCallUpdateFields::default();
    fields.status = Some(ToolCallStatus::Completed);
    control.events.lock().unwrap().update_scoped(SessionUpdate::ToolCallUpdate(ToolCallUpdate::new(ToolCallId::new("tool"), fields)), "acp-session").unwrap();
    assert!(!runner.store.events(session, 0, 100).unwrap().iter().any(|event| event.kind == "file_changed"));
}

#[test]
fn stop_clears_cancelled_permission_proposal() { // [ADR-0027.D3]
    use agent_client_protocol::v1::schema::{Diff, SessionUpdate, ToolCallContent, ToolCallId, ToolCallStatus, ToolCallUpdate, ToolCallUpdateFields};
    let (runner, session, control, _, _) = setup();
    let tool_id = events::scoped_tool_id("acp-session", "tool");
    control.events.lock().unwrap().proposed_diffs(&tool_id, &[ToolCallContent::Diff(Diff::new("file", "new\n"))]);
    let (tx, mut rx) = oneshot::channel();
    control.pending.lock().unwrap().insert("request".into(), PendingPermission {
        allow: None, deny: None, allow_always: None, tool_id, content: None, meta: Default::default(), answer: tx,
    });
    runner.stop(session, "task").unwrap();
    assert_eq!(rx.try_recv().unwrap(), RequestPermissionOutcome::Cancelled);
    let mut fields = ToolCallUpdateFields::default();
    fields.status = Some(ToolCallStatus::Completed);
    control.events.lock().unwrap().update_scoped(SessionUpdate::ToolCallUpdate(ToolCallUpdate::new(ToolCallId::new("tool"), fields)), "acp-session").unwrap();
    assert!(!runner.store.events(session, 0, 100).unwrap().iter().any(|event| event.kind == "file_changed"));
}

#[test]
fn denying_one_overlapping_permission_keeps_the_other_proposal() { // [ADR-0027.D3]
    use agent_client_protocol::v1::schema::{Diff, SessionUpdate, ToolCallContent, ToolCallId, ToolCallStatus, ToolCallUpdate, ToolCallUpdateFields};
    let (runner, session, control, _, _) = setup();
    let tool_id = events::scoped_tool_id("acp-session", "tool");
    control.events.lock().unwrap().proposed_diffs(&tool_id, &[ToolCallContent::Diff(Diff::new("file", "new\n"))]);
    let (first_tx, mut first_rx) = oneshot::channel();
    let (second_tx, _second_rx) = oneshot::channel();
    {
        let mut pending = control.pending.lock().unwrap();
        pending.insert("first".into(), PendingPermission { allow: None, deny: Some(PermissionOptionId::new("no")), allow_always: None, tool_id: tool_id.clone(), content: None, meta: Default::default(), answer: first_tx });
        pending.insert("second".into(), PendingPermission { allow: None, deny: None, allow_always: None, tool_id, content: None, meta: Default::default(), answer: second_tx });
    }
    runner.respond(session, "task", "first", "deny").unwrap();
    assert!(first_rx.try_recv().is_ok());
    let mut fields = ToolCallUpdateFields::default();
    fields.status = Some(ToolCallStatus::Completed);
    control.events.lock().unwrap().update_scoped(SessionUpdate::ToolCallUpdate(ToolCallUpdate::new(ToolCallId::new("tool"), fields)), "acp-session").unwrap();
    assert!(runner.store.events(session, 0, 100).unwrap().iter().any(|event| event.kind == "file_changed"));
}

#[test]
fn revised_plan_waits_for_old_attempt_and_ignores_its_late_outcome() {
    // [ADR-0017.D1] A cancelled process must not overlap or alter a new plan revision.
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, _, _, task) = setup();
        runner.registry.lock().unwrap().running.clear();
        runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id]).unwrap();
        let launches = Arc::new(AtomicU64::new(0));
        runner.launch = Arc::new(move |_| Some(launch(if launches.fetch_add(1, Ordering::Relaxed) == 0 { "stubborn" } else { "stop" })));
        session::propose(&runner.store, session_id, vec![task.clone()]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        assert_eq!(runner.start(session_id).unwrap(), ["task"]);
        let events = wait_for(&runner.store, session_id, "agent_thought", 1).await;
        let old_pid = events.iter().find(|event| event.kind == "agent_thought").unwrap().payload["text"].as_str().unwrap().to_owned();
        runner.cancel_session(session_id).unwrap();
        assert_eq!(session::propose(&runner.store, session_id, vec![task]).unwrap().revision, 2);
        session::approve(&runner.store, session_id, 2).unwrap();
        assert!(runner.start(session_id).unwrap().is_empty());
        assert_eq!(runner.plan(session_id).unwrap().unwrap().tasks[0].status, "queued");
        wait_for(&runner.store, session_id, "permission_request", 2).await;
        assert_eq!(runner.plan(session_id).unwrap().unwrap().tasks[0].status, "running");
        let alive = std::process::Command::new("kill").args(["-0", &old_pid]).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status().unwrap();
        assert!(!alive.success(), "old agent still runs alongside the revised plan");
        runner.shutdown();
    });
}

#[cfg(unix)]
#[test]
fn shutdown_terminates_descendants_in_the_agent_process_group() {
    // [ADR-0017.D2] App shutdown terminates a noncooperative agent's descendants too.
    tauri::async_runtime::block_on(async {
        let unique = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let marker = std::env::temp_dir().join(format!("bentobox-agent-child-{unique}"));
        let (mut runner, session_id, _, _, task) = setup();
        runner.registry.lock().unwrap().running.clear();
        runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id]).unwrap();
        let marker_path = marker.to_string_lossy().into_owned();
        runner.launch = Arc::new(move |_| { let mut spec = launch("group"); spec.args.push(marker_path.clone()); Some(spec) });
        session::propose(&runner.store, session_id, vec![task]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        assert_eq!(runner.start(session_id).unwrap(), ["task"]);
        wait_for(&runner.store, session_id, "permission_request", 1).await;
        let pid: libc::pid_t = std::fs::read_to_string(&marker).unwrap().parse().unwrap();
        runner.shutdown();
        tokio::time::timeout(Duration::from_secs(2), async {
            loop {
                // Signal zero only queries the process; ESRCH means it no longer exists.
                let result = unsafe { libc::kill(pid, 0) };
                if result == -1 && std::io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH) { break; }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        }).await.expect("agent descendant still exists after runner shutdown");
        std::fs::remove_file(marker).unwrap();
    });
}

#[test]
fn terminal_stop_reasons_are_recorded_as_task_failures() {
    // [ADR-0017.D1] ACP limit and refusal stop reasons are preserved after the plan transition.
    tauri::async_runtime::block_on(async {
        for reason in ["max_tokens", "max_turn_requests", "refusal"] {
            let (mut runner, session_id, _, _, task) = setup();
            runner.registry.lock().unwrap().running.clear();
            runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id]).unwrap();
            runner.launch = Arc::new(move |_| Some(launch(reason)));
            session::propose(&runner.store, session_id, vec![task]).unwrap();
            session::approve(&runner.store, session_id, 1).unwrap();
            assert_eq!(runner.start(session_id).unwrap(), ["task"]);
            let events = wait_for(&runner.store, session_id, "task_state", 2).await;
            let failure = events.iter().find(|event| event.kind == "task_state" && event.payload["status"] == "failed").unwrap();
            assert_eq!(failure.payload["reason"], reason);
            assert_eq!(runner.plan(session_id).unwrap().unwrap().tasks[0].status, "failed");
        }
    });
}

#[test]
fn authentication_required_is_recorded_only_for_advertised_authentication() {
    // [ADR-0017.D1] Authentication remains agent-owned and an auth failure is visible.
    tauri::async_runtime::block_on(async {
        for (scenario, expected_reason) in [("auth_required", "authentication_required"), ("auth_unadvertised", "protocol_error")] {
            let (mut runner, session_id, _, _, task) = setup();
            runner.registry.lock().unwrap().running.clear();
            runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id]).unwrap();
            runner.launch = Arc::new(move |_| Some(launch(scenario)));
            session::propose(&runner.store, session_id, vec![task]).unwrap();
            session::approve(&runner.store, session_id, 1).unwrap();
            assert_eq!(runner.start(session_id).unwrap(), ["task"]);
            let events = wait_for(&runner.store, session_id, "task_state", 2).await;
            let failure = events.iter().find(|event| event.kind == "task_state" && event.payload["status"] == "failed").unwrap();
            assert_eq!(failure.payload["reason"], expected_reason);
            assert!(events.iter().any(|event| event.kind == "agent_log" && event.payload["text"].as_str().is_some_and(|text| text.contains("Authentication required"))));
        }
    });
}

#[test]
fn initialize_advertises_no_fs_and_no_terminal_capabilities() {
    // [ADR-0017.D1] The client advertises no fs and no terminal capability to the agent.
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, _, _, task) = setup();
        runner.registry.lock().unwrap().running.clear();
        runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id]).unwrap();
        runner.launch = Arc::new(|_| Some(launch("capabilities")));
        session::propose(&runner.store, session_id, vec![task]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        assert_eq!(runner.start(session_id).unwrap(), ["task"]);
        let events = wait_for(&runner.store, session_id, "task_state", 2).await;
        let log = events.iter().find(|e| e.kind == "agent_log" && e.payload["text"].as_str().is_some_and(|t| t.contains("CAPS"))).unwrap();
        let text = log.payload["text"].as_str().unwrap();
        assert!(text.contains("terminal=False"));
        assert!(text.contains("read=none") || text.contains("read=False"));
        assert!(text.contains("write=none") || text.contains("write=False"));
        runner.shutdown();
    });
}

#[test]
fn mode_order_prefers_auto_over_accept_edits_and_never_selects_bypass() {
    // [ADR-0018.D3] the default mode is chosen from the advertised list in the order auto, acceptEdits, default, and bypassPermissions is never chosen automatically
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, _, _, task) = setup();
        runner.registry.lock().unwrap().running.clear();
        runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id]).unwrap();
        runner.launch = Arc::new(|_| Some(launch("modes")));
        session::propose(&runner.store, session_id, vec![task]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        assert_eq!(runner.start(session_id).unwrap(), ["task"]);
        let events = wait_for(&runner.store, session_id, "session_modes", 1).await;
        let mode_event = events.iter().find(|e| e.kind == "session_modes").unwrap();
        assert_eq!(mode_event.payload["current"], "auto");
        assert_eq!(mode_event.payload["plan_task_id"], "task");
        let available = mode_event.payload["available"].as_array().unwrap();
        assert_eq!(available.len(), 4);

        runner.set_mode(session_id, "task", "bypassPermissions").await.unwrap();
        let events = wait_for(&runner.store, session_id, "session_mode_changed", 1).await;
        let changed = events.iter().find(|e| e.kind == "session_mode_changed").unwrap();
        assert_eq!(changed.payload["current"], "bypassPermissions");

        assert!(runner.set_mode(session_id, "task", "nonexistent").await.is_err());
        runner.shutdown();
    });
}

#[test]
fn adr0022_config_modes_fallback_and_native_precedence() {
    // [ADR-0022.D3] Mode config values are used only without native modes, and bypass is never selected automatically.
    tauri::async_runtime::block_on(async {
        for (scenario, expected, count) in [("config_modes", "custom", 2), ("config_modes_empty", "custom", 2), ("config_modes_with_session", "native", 1)] {
            let (mut runner, session_id, _, _, task) = setup();
            runner.registry.lock().unwrap().running.clear();
            runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id]).unwrap();
            runner.launch = Arc::new(move |_| Some(launch(scenario)));
            session::propose(&runner.store, session_id, vec![task]).unwrap();
            session::approve(&runner.store, session_id, 1).unwrap();
            runner.start(session_id).unwrap();
            let events = wait_for(&runner.store, session_id, "session_modes", 1).await;
            let mode_event = events.iter().find(|event| event.kind == "session_modes").unwrap();
            assert_eq!(mode_event.payload["current"], expected);
            assert_eq!(mode_event.payload["available"].as_array().unwrap().len(), count);
            if scenario != "config_modes_with_session" {
                runner.set_mode(session_id, "task", "bypassPermissions").await.unwrap();
                assert!(runner.set_mode(session_id, "task", "unknown").await.is_err());
                let events = wait_for(&runner.store, session_id, "session_mode_changed", 1).await;
                assert_eq!(events.iter().find(|event| event.kind == "session_mode_changed").unwrap().payload["current"], "bypassPermissions");
            } else {
                runner.set_mode(session_id, "task", "native").await.unwrap();
                assert!(runner.set_mode(session_id, "task", "custom").await.is_err());
            }
            runner.shutdown();
        }
    });
}

// [ADR-0022.D3] Updated mode options remain live without overriding native session modes.
#[test]
fn adr0022_config_mode_updates_follow_native_precedence() {
    tauri::async_runtime::block_on(async {
        for scenario in ["config_modes_update", "native_modes_update"] {
            let (runner, session_id, control, stop, task) = setup();
            let worker = runner.clone();
            let cwd = std::env::temp_dir().to_string_lossy().into_owned();
            let handle = tauri::async_runtime::spawn(async move {
                worker.execute(session_id, &task, &cwd, control, stop, launch(scenario), Duration::from_secs(5)).await
            });
            wait_for(&runner.store, session_id, "agent_message", 1).await;
            let events = runner.store.events(session_id, 0, 1000).unwrap();
            let modes: Vec<_> = events.iter().filter(|event| event.kind == "session_modes").collect();
            if scenario == "config_modes_update" {
                assert_eq!(modes.len(), 2);
                assert_eq!(modes[1].payload["current"], "ask");
                assert_eq!(modes[1].payload["available"][1]["id"], "code");
                runner.set_mode(session_id, "task", "code").await.unwrap();
                assert!(runner.set_mode(session_id, "task", "custom").await.is_err());
            } else {
                assert_eq!(modes.len(), 1);
                assert_eq!(modes[0].payload["current"], "native");
                assert!(runner.set_mode(session_id, "task", "code").await.is_err());
            }
            runner.stop(session_id, "task").unwrap();
            assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
        }
    });
}

// [ADR-0018.D3] Native ACP current-mode notifications update the live composer mode.
#[test]
fn native_mode_notification_updates_current_mode() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("native_mode_notification"), Duration::from_secs(5)).await
        });
        let events = wait_for(&runner.store, session_id, "agent_message", 1).await;
        let changed = events.iter().filter(|event| event.kind == "session_mode_changed").last().unwrap();
        assert_eq!(changed.payload["current"], "other");
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0018.D3] A native current-mode notification is not overwritten by an in-flight response.
#[test]
fn native_mode_notification_during_request_wins() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("native_mode_response_race"), Duration::from_secs(5)).await
        });
        wait_for(&runner.store, session_id, "agent_message", 1).await;
        runner.set_mode(session_id, "task", "other").await.unwrap();
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        assert!(events.iter().all(|event| event.kind != "session_mode_changed" || event.payload["current"] != "other"));
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0022.D3] The set-config response can replace the available modes and actual selection.
#[test]
fn adr0022_config_mode_response_updates_selection_and_options() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("config_modes_response"), Duration::from_secs(5)).await
        });
        wait_for(&runner.store, session_id, "agent_message", 1).await;
        runner.set_mode(session_id, "task", "bypassPermissions").await.unwrap();
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        let updates: Vec<_> = events.iter().filter(|event| event.kind == "session_modes").collect();
        assert_eq!(updates.len(), 2);
        assert_eq!(updates[1].payload["current"], "ask");
        assert_eq!(updates[1].payload["available"][1]["id"], "code");
        assert_eq!(events.iter().find(|event| event.kind == "session_mode_changed").unwrap().payload["current"], "ask");
        runner.set_mode(session_id, "task", "code").await.unwrap();
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0022.D3] A live mode update during a request is not overwritten by its older response.
#[test]
fn adr0022_mode_notification_during_request_wins() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("mode_update_before_response"), Duration::from_secs(5)).await
        });
        wait_for(&runner.store, session_id, "agent_message", 1).await;
        runner.set_mode(session_id, "task", "bypassPermissions").await.unwrap();
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        let modes = events.iter().filter(|event| event.kind == "session_modes").last().unwrap();
        assert_eq!(modes.payload["current"], "ask");
        assert_eq!(modes.payload["available"][0]["id"], "ask");
        assert!(runner.set_mode(session_id, "task", "bypassPermissions").await.is_err());
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0022.D3] Initial safe-mode negotiation reports the agent's returned options and selection.
#[test]
fn adr0022_initial_config_mode_response_updates_options() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("config_modes_initial_response"), Duration::from_secs(5)).await
        });
        let events = wait_for(&runner.store, session_id, "agent_message", 1).await;
        let modes = events.iter().find(|event| event.kind == "session_modes").unwrap();
        assert_eq!(modes.payload["current"], "ask");
        assert_eq!(modes.payload["available"][1]["id"], "code");
        runner.set_mode(session_id, "task", "code").await.unwrap();
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0022.D3] Initial mode negotiation uses the complete returned model and effort snapshot.
#[test]
fn adr0022_initial_mode_response_refreshes_model_and_effort() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("initial_mode_snapshot"), Duration::from_secs(5)).await
        });
        let events = wait_for(&runner.store, session_id, "agent_message", 1).await;
        let modes = events.iter().find(|event| event.kind == "session_modes").unwrap();
        let models = events.iter().find(|event| event.kind == "session_models").unwrap();
        let efforts = events.iter().find(|event| event.kind == "session_efforts").unwrap();
        assert_eq!(modes.payload["current"], "ask");
        assert_eq!(models.payload["current"], "new");
        assert_eq!(models.payload["available"][0]["id"], "new");
        assert_eq!(efforts.payload["current"], "high");
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0022.D3] A user-selected mode refreshes other options from the same complete response.
#[test]
fn adr0022_manual_mode_response_refreshes_model_and_effort() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("manual_mode_snapshot"), Duration::from_secs(5)).await
        });
        wait_for(&runner.store, session_id, "agent_message", 1).await;
        runner.set_mode(session_id, "task", "bypassPermissions").await.unwrap();
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        let models = events.iter().filter(|event| event.kind == "session_models").last().unwrap();
        let efforts = events.iter().filter(|event| event.kind == "session_efforts").last().unwrap();
        assert_eq!(models.payload["current"], "new");
        assert_eq!(models.payload["available"][0]["id"], "new");
        assert_eq!(efforts.payload["current"], "high");
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0022.D3] A complete mode response removes model and effort selectors that disappeared.
#[test]
fn adr0022_manual_mode_response_removes_model_and_effort() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("manual_mode_removed"), Duration::from_secs(5)).await
        });
        wait_for(&runner.store, session_id, "agent_message", 1).await;
        runner.set_mode(session_id, "task", "bypassPermissions").await.unwrap();
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        let models = events.iter().filter(|event| event.kind == "session_models").last().unwrap();
        let efforts = events.iter().filter(|event| event.kind == "session_efforts").last().unwrap();
        assert_eq!(models.payload["available"], json!([]));
        assert!(models.payload["current"].is_null());
        assert!(efforts.payload["configId"].is_null());
        assert!(runner.set_model(session_id, "task", "old").await.is_err());
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0021.D2] A complete live config update can remove the advertised model selector.
#[test]
fn adr0021_live_model_update_removes_disappeared_selector() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("model_removed_update"), Duration::from_secs(5)).await
        });
        let events = wait_for(&runner.store, session_id, "agent_message", 1).await;
        let models = events.iter().filter(|event| event.kind == "session_models").last().unwrap();
        assert_eq!(models.payload["available"], json!([]));
        assert!(models.payload["current"].is_null());
        assert!(runner.set_model(session_id, "task", "gpt-4o").await.is_err());
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0032.D2] The flyout and saved effort follow the authoritative config response.
#[test]
fn adr0032_effort_response_refreshes_advertised_options() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("effort_response_rewrite"), Duration::from_secs(5)).await
        });
        wait_for(&runner.store, session_id, "agent_message", 1).await;
        runner.set_effort(session_id, "task", Some("xhigh")).await.unwrap();
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        let efforts = events.iter().filter(|event| event.kind == "session_efforts").last().unwrap();
        assert_eq!(efforts.payload["configId"], "new-reasoning");
        assert_eq!(efforts.payload["current"], "max");
        assert_eq!(efforts.payload["available"][0]["id"], "max");
        assert_eq!(runner.store.session_effort(session_id).unwrap().as_deref(), Some("max"));
        assert!(runner.set_effort(session_id, "task", Some("xhigh")).await.is_err());
        assert!(runner.set_effort(session_id, "task", Some("max")).await.is_ok());
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0032.D2] An effort selector removed by the agent is cleared rather than invented.
#[test]
fn adr0032_effort_response_removes_selector() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("effort_response_removed"), Duration::from_secs(5)).await
        });
        wait_for(&runner.store, session_id, "agent_message", 1).await;
        runner.set_effort(session_id, "task", Some("xhigh")).await.unwrap();
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        let efforts = events.iter().filter(|event| event.kind == "session_efforts").last().unwrap();
        assert!(efforts.payload["configId"].is_null());
        assert_eq!(runner.store.session_effort(session_id).unwrap(), None);
        assert!(runner.set_effort(session_id, "task", Some("xhigh")).await.is_err());
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0032.D2] Applying a persisted effort before the first prompt records the agent's actual value.
#[test]
fn adr0032_initial_effort_response_synchronizes_saved_value() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        runner.store.set_session_effort(session_id, Some("xhigh")).unwrap();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("effort_response_rewrite"), Duration::from_secs(5)).await
        });
        wait_for(&runner.store, session_id, "agent_message", 1).await;
        assert_eq!(runner.store.session_effort(session_id).unwrap().as_deref(), Some("max"));
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0021.D2] A model change publishes and persists the model options the agent actually returns.
#[test]
fn adr0021_model_response_refreshes_catalog_and_persistence() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("model_response_rewrite"), Duration::from_secs(5)).await
        });
        wait_for(&runner.store, session_id, "agent_message", 1).await;
        runner.set_model(session_id, "task", "new").await.unwrap();
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        let models = events.iter().filter(|event| event.kind == "session_models").last().unwrap();
        assert_eq!(models.payload["current"], "final");
        assert_eq!(models.payload["available"][0]["id"], "final");
        assert_eq!(runner.store.session_model(session_id).unwrap().as_deref(), Some("final"));
        assert!(runner.set_model(session_id, "task", "new").await.is_err());
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0021.D2] Initial model negotiation publishes the agent's returned model before the prompt.
#[test]
fn adr0021_initial_model_response_refreshes_catalog_and_persistence() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        runner.store.set_session_model(session_id, Some("new")).unwrap();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("model_response_rewrite"), Duration::from_secs(5)).await
        });
        let events = wait_for(&runner.store, session_id, "agent_message", 1).await;
        let models = events.iter().filter(|event| event.kind == "session_models").last().unwrap();
        assert_eq!(models.payload["current"], "final");
        assert_eq!(models.payload["available"][0]["id"], "final");
        assert_eq!(runner.store.session_model(session_id).unwrap().as_deref(), Some("final"));
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0021.D2] A live model update during a request is not overwritten by its older response.
#[test]
fn adr0021_model_notification_during_request_wins() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("model_update_before_response"), Duration::from_secs(5)).await
        });
        wait_for(&runner.store, session_id, "agent_message", 1).await;
        runner.set_model(session_id, "task", "claude-3-5-haiku-latest").await.unwrap();
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        let models = events.iter().filter(|event| event.kind == "session_models").last().unwrap();
        assert_eq!(models.payload["current"], "updated-model");
        assert_eq!(runner.store.session_model(session_id).unwrap().as_deref(), Some("updated-model"));
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0021.D2] A catalog update retains the selected model even when it is unchanged.
#[test]
fn adr0021_model_update_preserves_unchanged_current_value() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("model_same_update"), Duration::from_secs(5)).await
        });
        let events = wait_for(&runner.store, session_id, "agent_message", 1).await;
        let catalogs: Vec<_> = events.iter().filter(|event| event.kind == "session_models").collect();
        assert_eq!(catalogs.len(), 2);
        assert_eq!(catalogs[1].payload["current"], "old");
        assert_eq!(catalogs[1].payload["available"].as_array().unwrap().len(), 3);
        assert!(events.iter().all(|event| event.kind != "session_model_changed"));
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0022.D3] Model changes refresh config modes without superseding native modes.
#[test]
fn adr0022_model_response_refreshes_config_modes() {
    tauri::async_runtime::block_on(async {
        for scenario in ["model_modes_response", "model_native_modes_response"] {
            let (runner, session_id, control, stop, task) = setup();
            let worker = runner.clone();
            let cwd = std::env::temp_dir().to_string_lossy().into_owned();
            let handle = tauri::async_runtime::spawn(async move {
                worker.execute(session_id, &task, &cwd, control, stop, launch(scenario), Duration::from_secs(5)).await
            });
            wait_for(&runner.store, session_id, "agent_message", 1).await;
            runner.set_model(session_id, "task", "new").await.unwrap();
            let events = runner.store.events(session_id, 0, 1000).unwrap();
            let modes: Vec<_> = events.iter().filter(|event| event.kind == "session_modes").collect();
            if scenario == "model_modes_response" {
                assert_eq!(modes.len(), 2);
                assert_eq!(modes[1].payload["current"], "ask");
                runner.set_mode(session_id, "task", "code").await.unwrap();
            } else {
                assert_eq!(modes.len(), 1);
                assert!(runner.set_mode(session_id, "task", "code").await.is_err());
            }
            runner.stop(session_id, "task").unwrap();
            assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
        }
    });
}

// [ADR-0022.D3] Applying the stored model before the first prompt refreshes config modes.
#[test]
fn adr0022_initial_model_response_refreshes_config_modes() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, mut task) = setup();
        task.model = Some("new".into());
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("model_modes_response"), Duration::from_secs(5)).await
        });
        let events = wait_for(&runner.store, session_id, "agent_message", 1).await;
        let modes: Vec<_> = events.iter().filter(|event| event.kind == "session_modes").collect();
        assert_eq!(modes.len(), 2);
        assert_eq!(modes[1].payload["current"], "ask");
        runner.set_mode(session_id, "task", "code").await.unwrap();
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0022.D3] Applying effort consumes mode options returned in the same config response.
#[test]
fn adr0022_effort_response_refreshes_config_modes() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("effort_modes_response"), Duration::from_secs(5)).await
        });
        wait_for(&runner.store, session_id, "agent_message", 1).await;
        runner.set_effort(session_id, "task", Some("xhigh")).await.unwrap();
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        let modes: Vec<_> = events.iter().filter(|event| event.kind == "session_modes").collect();
        assert_eq!(modes.len(), 2);
        assert_eq!(modes[1].payload["current"], "ask");
        runner.set_mode(session_id, "task", "code").await.unwrap();
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0022.D3] An authoritative response that removes the mode option clears stale modes.
#[test]
fn adr0022_config_response_removes_modes() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("config_modes_removed"), Duration::from_secs(5)).await
        });
        wait_for(&runner.store, session_id, "agent_message", 1).await;
        runner.set_mode(session_id, "task", "bypassPermissions").await.unwrap();
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        let modes: Vec<_> = events.iter().filter(|event| event.kind == "session_modes").collect();
        assert_eq!(modes.len(), 2);
        assert_eq!(modes[1].payload["available"], json!([]));
        assert!(modes[1].payload["current"].is_null());
        assert!(runner.set_mode(session_id, "task", "custom").await.is_err());
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

#[test]
fn mode_avoids_bypass_permissions_when_preferred_modes_absent() {
    // [ADR-0018.D3] bypassPermissions is never chosen automatically even if it is the current mode
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, _, _, task) = setup();
        runner.registry.lock().unwrap().running.clear();
        runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id]).unwrap();
        runner.launch = Arc::new(|_| Some(launch("modes_no_preferred")));
        session::propose(&runner.store, session_id, vec![task]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        assert_eq!(runner.start(session_id).unwrap(), ["task"]);
        let events = wait_for(&runner.store, session_id, "session_modes", 1).await;
        let mode_event = events.iter().find(|e| e.kind == "session_modes").unwrap();
        assert_eq!(mode_event.payload["current"], "custom");
        runner.shutdown();
    });
}

#[test]
fn agent_without_modes_still_produces_permission_prompts() {
    // [ADR-0018.D3] an agent with no modes still produces permission prompts
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, _, _, task) = setup();
        runner.registry.lock().unwrap().running.clear();
        runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id]).unwrap();
        runner.launch = Arc::new(|_| Some(launch("allow")));
        session::propose(&runner.store, session_id, vec![task]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        assert_eq!(runner.start(session_id).unwrap(), ["task"]);
        let events = wait_for(&runner.store, session_id, "permission_request", 1).await;
        assert!(events.iter().any(|e| e.kind == "permission_request"));
        assert!(events.iter().all(|e| e.kind != "session_modes"));
        runner.shutdown();
    });
}

#[test]
fn allow_always_sent_only_when_offered() {
    // [ADR-0018.D3] AllowAlways is sent only when offered
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let cwd_clone = cwd.clone();
        let handle = tauri::async_runtime::spawn(async move { worker.execute(session_id, &task, &cwd_clone, control, stop, launch("allow"), Duration::from_secs(5)).await });
        let events = wait_for(&runner.store, session_id, "permission_request", 1).await;
        let req = events.iter().find(|e| e.kind == "permission_request").unwrap();
        assert_eq!(req.payload["allow_always"], false);
        let id = req.payload["request_id"].as_str().unwrap();
        assert!(runner.respond(session_id, "task", id, "allow_always").is_err());
        runner.respond(session_id, "task", id, "allow").unwrap();
        wait_for(&runner.store, session_id, "permission_resolved", 1).await;
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));

        let (runner2, session_id2, control2, stop2, task2) = setup();
        let worker2 = runner2.clone();
        let handle2 = tauri::async_runtime::spawn(async move { worker2.execute(session_id2, &task2, &cwd, control2, stop2, launch("allow_always"), Duration::from_secs(5)).await });
        let events2 = wait_for(&runner2.store, session_id2, "permission_request", 1).await;
        let req2 = events2.iter().find(|e| e.kind == "permission_request").unwrap();
        assert_eq!(req2.payload["allow_always"], true);
        let id2 = req2.payload["request_id"].as_str().unwrap();
        runner2.respond(session_id2, "task", id2, "allow_always").unwrap();
        wait_for(&runner2.store, session_id2, "permission_resolved", 1).await;
        runner2.stop(session_id2, "task").unwrap();
        assert_eq!(handle2.await.unwrap().unwrap(), ("cancelled", None));
    });
}

#[test]
fn multi_turn_second_message_reuses_same_acp_session() {
    // [ADR-0018.D2] a second message reuses the same ACP session
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, _, _, task) = setup();
        runner.registry.lock().unwrap().running.clear();
        runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id]).unwrap();
        runner.launch = Arc::new(|_| Some(launch("multi_turn")));
        session::propose(&runner.store, session_id, vec![task]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        assert_eq!(runner.start(session_id).unwrap(), ["task"]);

        tokio::time::timeout(Duration::from_secs(5), async { loop {
            if runner.plan(session_id).unwrap().unwrap().tasks[0].status == "review" { break; }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }}).await.unwrap();

        let events = runner.store.events(session_id, 0, 1000).unwrap();
        let msg1 = events.iter().find(|e| e.kind == "agent_message").unwrap().payload["text"].as_str().unwrap();
        let parsed1: serde_json::Value = serde_json::from_str(msg1).unwrap();
        assert_eq!(parsed1["turn"], 1);
        let session_id_str = parsed1["channel"].as_str().unwrap().to_string();

        runner.send(session_id, "task", "Follow up message".into()).unwrap();

        tokio::time::timeout(Duration::from_secs(5), async { loop {
            let events = runner.store.events(session_id, 0, 1000).unwrap();
            if events.iter().filter(|e| e.kind == "agent_message").count() >= 2 {
                let plan = runner.plan(session_id).unwrap().unwrap();
                if plan.tasks[0].status == "review" { break; }
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }}).await.unwrap();

        let events = runner.store.events(session_id, 0, 1000).unwrap();
        let msgs: Vec<_> = events.iter().filter(|e| e.kind == "agent_message").collect();
        let parsed2: serde_json::Value = serde_json::from_str(msgs[1].payload["text"].as_str().unwrap()).unwrap();
        assert_eq!(parsed2["turn"], 2);
        assert_eq!(parsed2["channel"], session_id_str);
        assert_eq!(parsed2["prompt"], format!("{LANGUAGE_INSTRUCTION}\n\nFollow up message"));

        runner.shutdown();
    });
}

#[test]
fn title_model_selection_per_harness_with_fallback() {
    // [ADR-0018.D5] for each harness, the title model is picked from the advertised list (haiku, luna, a free model), and any other harness or a missing match falls back to the main chat's current model
    tauri::async_runtime::block_on(async {
        for (harness, expected_model) in [
            ("claude-code", "claude-3-5-haiku-latest"),
            ("codex", "codex-luna-mini"),
            ("opencode", "opencode-free-model"),
            ("other-agent", "None"),
        ] {
            let captured_title = Arc::new(Mutex::new(None));
            let cap = captured_title.clone();
            let store = Store::open(":memory:").unwrap();
            let session_id = store.create_session("active").unwrap();
            store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id]).unwrap();
            let mut runner = Runner::with_emitters(store.clone(), Arc::new(|_, _| {}), Arc::new(move |_, title| {
                *cap.lock().unwrap() = Some(title.to_string());
            }));
            runner.launch = Arc::new(|_| Some(launch("models")));
            let task = PlanTask { id: "task".into(), title: "Write an algorithm".into(), team: "".into(), pinned: false, prompt: None, base_branch: None, start_commit: None, harness: harness.into(), model: None, effort: None, worktree: false, files: vec![], dependencies: vec![], estimated_tokens: None, status: "queued".into() };
            session::propose(&runner.store, session_id, vec![task]).unwrap();
            session::approve(&runner.store, session_id, 1).unwrap();
            runner.start(session_id).unwrap();

            tokio::time::timeout(Duration::from_secs(5), async { loop {
                if captured_title.lock().unwrap().is_some() { break; }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }}).await.unwrap();

            let title = captured_title.lock().unwrap().clone().unwrap();
            assert!(title.contains(expected_model), "harness {harness} expected {expected_model}, got {title}");
            runner.shutdown();
        }
    });
}

#[test]
fn title_prompt_and_reply_do_not_appear_in_chat_event_log() {
    // [ADR-0018.D5] the title prompt and reply do not appear in the chat event log
    tauri::async_runtime::block_on(async {
        let (runner, session_id, _, _, task) = setup();
        let captured_title = Arc::new(Mutex::new(None));
        let cap = captured_title.clone();
        let mut runner = Runner::with_emitters(runner.store.clone(), Arc::new(|_, _| {}), Arc::new(move |_, title| { *cap.lock().unwrap() = Some(title.to_string()); }));
        runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id]).unwrap();
        runner.launch = Arc::new(|_| Some(launch("models")));
        session::propose(&runner.store, session_id, vec![task]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        runner.start(session_id).unwrap();

        tokio::time::timeout(Duration::from_secs(5), async { loop {
            if captured_title.lock().unwrap().is_some() { break; }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }}).await.unwrap();

        let title = captured_title.lock().unwrap().clone().unwrap();
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        assert!(!events.iter().any(|e| e.payload.to_string().contains("Generate a short plain-text title")));
        assert!(!events.iter().any(|e| e.kind == "agent_message" && e.payload.to_string().contains(&title)), "title reply {title} leaked into the chat log");
        runner.shutdown();
    });
}

#[test]
fn typed_title_not_overwritten_by_generated_title() {
    // [ADR-0018.D5] a title the user typed is not overwritten by the generated one
    tauri::async_runtime::block_on(async {
        let store = Store::open(":memory:").unwrap();
        let root = std::env::temp_dir().to_string_lossy().to_string();
        let proj = store.add_project("proj", &root).unwrap();
        let session = store.create_named_session("User Typed Title", proj.id, &root, false).unwrap();
        let mut runner = Runner::with_emitter(store.clone(), Arc::new(|_, _| {}));
        runner.launch = Arc::new(|_| Some(launch("models")));
        let task = PlanTask { id: "task".into(), title: "Do work".into(), team: "".into(), pinned: false, prompt: None, base_branch: None, start_commit: None, harness: "fake".into(), model: None, effort: None, worktree: false, files: vec![], dependencies: vec![], estimated_tokens: None, status: "queued".into() };
        session::propose(&runner.store, session.id, vec![task]).unwrap();
        session::approve(&runner.store, session.id, 1).unwrap();
        runner.start(session.id).unwrap();
        tokio::time::timeout(Duration::from_secs(5), async { loop {
            let plan = runner.plan(session.id).unwrap().unwrap();
            if plan.tasks[0].status == "review" { break; }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }}).await.unwrap();
        let sessions = runner.store.list_sessions().unwrap();
        let current = sessions.into_iter().find(|s| s.id == session.id).unwrap();
        assert_eq!(current.title, "User Typed Title");
        runner.shutdown();
    });
}

#[test]
fn failed_or_timed_out_title_keeps_truncated_first_message() {
    // [ADR-0018.D5] a failed or timed-out title call keeps the truncated first message as the title
    tauri::async_runtime::block_on(async {
        let store = Store::open(":memory:").unwrap();
        let root = std::env::temp_dir().to_string_lossy().to_string();
        let proj = store.add_project("proj", &root).unwrap();
        let session = store.create_named_session("New session", proj.id, &root, false).unwrap();
        let mut runner = Runner::with_emitter(store.clone(), Arc::new(|_, _| {}));
        runner.launch = Arc::new(|_| Some(launch("title_fail")));
        let task = PlanTask { id: "task".into(), title: "Investigate and solve the issue with concurrency in runner".into(), team: "".into(), pinned: false, prompt: None, base_branch: None, start_commit: None, harness: "fake".into(), model: None, effort: None, worktree: false, files: vec![], dependencies: vec![], estimated_tokens: None, status: "queued".into() };
        session::propose(&runner.store, session.id, vec![task]).unwrap();
        session::approve(&runner.store, session.id, 1).unwrap();
        runner.start(session.id).unwrap();
        tokio::time::timeout(Duration::from_secs(5), async { loop {
            let plan = runner.plan(session.id).unwrap().unwrap();
            if plan.tasks[0].status == "review" { break; }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }}).await.unwrap();
        let sessions = runner.store.list_sessions().unwrap();
        let current = sessions.into_iter().find(|s| s.id == session.id).unwrap();
        assert_eq!(current.title, "Investigate and solve the issue");
        runner.shutdown();
    });
}

#[test]
fn non_git_project_runs_in_project_root_without_worktree() {
    // [ADR-0019.D2] Register non-git directories with a warning and run agents directly in the selected directory
    tauri::async_runtime::block_on(async {
        let unique = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let root = std::env::temp_dir().join(format!("bentobox-nongit-{unique}"));
        std::fs::create_dir_all(&root).unwrap();
        let canonical_root = root.canonicalize().unwrap();
        let (runner, session_id, control, stop, mut task) = setup();
        task.worktree = true;
        let worker = runner.clone();
        let canon_str = canonical_root.to_str().unwrap().to_string();
        let handle = tauri::async_runtime::spawn(async move { worker.execute(session_id, &task, &canon_str, control, stop, launch("inspect"), Duration::from_secs(5)).await });
        let events = wait_for(&runner.store, session_id, "agent_message", 1).await;
        let handoff = events.iter().find(|event| event.kind == "handoff").unwrap();
        assert_eq!(handoff.payload["handoff"]["worktree_path"], canonical_root.to_str().unwrap());
        assert!(handoff.payload.get("branch").is_none());

        let received = events.iter().find(|event| event.kind == "agent_message").unwrap().payload["text"].as_str().unwrap();
        let received: serde_json::Value = serde_json::from_str(received).unwrap();
        assert_eq!(received["cwd"], canonical_root.to_str().unwrap());

        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
        std::fs::remove_dir_all(root).unwrap();
    });
}

#[test]
fn stale_prompt_notify_does_not_fail_idle_task() {
    // [ADR-0018.D2] Stale prompt_notify does not fall through to failed protocol_error
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, _, _, task) = setup();
        runner.registry.lock().unwrap().running.clear();
        runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id]).unwrap();
        runner.launch = Arc::new(|_| Some(launch("multi_turn")));
        session::propose(&runner.store, session_id, vec![task]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        runner.start(session_id).unwrap();

        tokio::time::timeout(Duration::from_secs(5), async { loop {
            if runner.plan(session_id).unwrap().unwrap().tasks[0].status == "review" { break; }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }}).await.unwrap();

        // Spurious prompt_notify permit with empty queue
        let control = runner.control(session_id, "task").unwrap();
        control.prompt_notify.notify_one();

        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!(runner.plan(session_id).unwrap().unwrap().tasks[0].status, "review");

        // Real follow up prompt works normally
        runner.send(session_id, "task", "Valid turn".into()).unwrap();
        tokio::time::timeout(Duration::from_secs(5), async { loop {
            let events = runner.store.events(session_id, 0, 1000).unwrap();
            if events.iter().filter(|e| e.kind == "agent_message").count() >= 2 {
                if runner.plan(session_id).unwrap().unwrap().tasks[0].status == "review" { break; }
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }}).await.unwrap();

        runner.shutdown();
    });
}

#[test]
fn recover_marks_orphaned_review_tasks_interrupted() {
    // [ADR-0018.D2] Startup recovery marks orphaned review tasks failed with reason interrupted
    let store = Store::open(":memory:").unwrap();
    let session_id = store.create_session("active").unwrap();
    let runner = Runner::with_emitter(store.clone(), Arc::new(|_, _| {}));
    let task = PlanTask { id: "task-r".into(), title: "Review task".into(), team: "".into(), pinned: false, prompt: None, base_branch: None, start_commit: None, harness: "fake".into(), model: None, effort: None, worktree: false, files: vec![], dependencies: vec![], estimated_tokens: None, status: "queued".into() };
    session::propose(&store, session_id, vec![task]).unwrap();
    session::approve(&store, session_id, 1).unwrap();
    session::transition(&store, session_id, "task-r", "running").unwrap();
    session::transition(&store, session_id, "task-r", "review").unwrap();

    runner.recover().unwrap();

    let plan = runner.plan(session_id).unwrap().unwrap();
    assert_eq!(plan.tasks[0].status, "failed");
    let events = store.events(session_id, 0, 100).unwrap();
    let fail_event = events.iter().find(|e| e.kind == "task_state" && e.payload["status"] == "failed").unwrap();
    assert_eq!(fail_event.payload["reason"], "interrupted");
}

#[test]
fn idle_review_agent_is_evicted_for_waiting_task_and_resumes_on_message() {
    // [ADR-0083.D1] A full harness stops its longest-idle agent for a waiting task; the evicted task stays in review and resumes.
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, _, _, template) = setup();
        runner.registry.lock().unwrap().running.clear();
        runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id]).unwrap();
        runner.launch = Arc::new(|_| Some(launch("multi_turn")));
        let tasks = (0..4).map(|i| {
            let mut t = template.clone();
            t.id = format!("t-{i}");
            t
        }).collect();
        session::propose(&runner.store, session_id, tasks).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        assert_eq!(runner.start(session_id).unwrap().len(), 4);

        // The fourth agent waits for the harness, then evicts an idle one instead of waiting forever.
        tokio::time::timeout(Duration::from_secs(10), async { loop {
            let plan = runner.plan(session_id).unwrap().unwrap();
            let evicted = runner.store.events(session_id, 0, 1000).unwrap().iter().any(|e| e.kind == "task_state" && e.payload["reason"] == "evicted_idle");
            if evicted && plan.tasks.iter().all(|t| t.status == "review") { break; }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }}).await.unwrap();
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        let evicted = events.iter().find(|e| e.kind == "task_state" && e.payload["reason"] == "evicted_idle").unwrap().payload["plan_task_id"].as_str().unwrap().to_owned();
        assert!(!runner.registry.lock().unwrap().running.contains_key(&(session_id, evicted.clone())));
        assert_eq!(events.iter().filter(|e| e.kind == "task_state" && e.payload["reason"] == "evicted_idle").count(), 1, "one waiting task evicts one agent");

        // A message to the evicted agent resumes it.
        runner.send(session_id, &evicted, "continue".into()).unwrap();
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        assert!(events.iter().any(|e| e.kind == "user_message" && e.payload["text"] == "continue" && e.payload["plan_task_id"] == evicted.as_str()));
        assert_ne!(runner.plan(session_id).unwrap().unwrap().tasks.iter().find(|t| t.id == evicted).unwrap().status, "cancelled");

        runner.shutdown();
    });
}

#[test]
fn full_harness_evicts_only_its_own_idle_agent() {
    // [ADR-0083.D1] Eviction frees a slot on the waiting task's harness, never another harness's agent.
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, _, _, template) = setup();
        runner.registry.lock().unwrap().running.clear();
        runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id]).unwrap();
        for id in ["claude", "codex"] {
            runner.store.connection().unwrap().execute("INSERT INTO settings (key,value_type,value) VALUES (?1,'string','\"1\"')", [format!("harness.{id}.concurrency")]).unwrap();
        }
        runner.launch = Arc::new(|_| Some(launch("multi_turn")));
        let tasks = [("other", "codex"), ("a", "claude"), ("b", "claude")].into_iter().map(|(id, harness)| {
            let mut t = template.clone();
            t.id = id.into();
            t.harness = harness.into();
            t
        }).collect();
        session::propose(&runner.store, session_id, tasks).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        runner.start(session_id).unwrap();
        tokio::time::timeout(Duration::from_secs(10), async { loop {
            let plan = runner.plan(session_id).unwrap().unwrap();
            let evicted = runner.store.events(session_id, 0, 1000).unwrap().iter().any(|e| e.kind == "task_state" && e.payload["reason"] == "evicted_idle");
            if evicted && plan.tasks.iter().all(|t| t.status == "review") { break; }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }}).await.unwrap();
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        let evicted: Vec<_> = events.iter().filter(|e| e.kind == "task_state" && e.payload["reason"] == "evicted_idle").map(|e| e.payload["plan_task_id"].as_str().unwrap().to_owned()).collect();
        assert_eq!(evicted.len(), 1);
        assert_ne!(evicted[0], "other", "the codex agent is never evicted for a claude task");
        assert!(runner.registry.lock().unwrap().running.contains_key(&(session_id, "other".to_string())));
        runner.shutdown();
    });
}

#[test]
fn session_transition_allows_review_to_running() {
    // [ADR-0018.D2] Task transition must allow review -> running for a subsequent turn
    let store = Store::open(":memory:").unwrap();
    let session = store.create_session("active").unwrap();
    let task = PlanTask { id: "task-1".into(), title: "Work".into(), team: "".into(), pinned: false, prompt: None, base_branch: None, start_commit: None, harness: "fake".into(), model: None, effort: None, worktree: false, files: vec![], dependencies: vec![], estimated_tokens: None, status: "queued".into() };
    session::propose(&store, session, vec![task]).unwrap();
    session::approve(&store, session, 1).unwrap();
    session::transition(&store, session, "task-1", "running").unwrap();
    session::transition(&store, session, "task-1", "review").unwrap();
    assert_eq!(session::transition(&store, session, "task-1", "running").unwrap().tasks[0].status, "running");
}

#[test]
fn adr0020_single_task_chat_message_reaches_agent_unchanged() {
    // [ADR-0020.D1] a single-task chat message reaches the agent exactly as typed
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let prompt_raw = "Hello assistant, how are you?";
        let mut task = task;
        task.title = prompt_raw.into();
        task.files = vec![];
        session::propose(&runner.store, session_id, vec![task.clone()]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.execute(session_id, &task, &cwd, control, stop, launch("inspect"), Duration::from_secs(5)).await });
        let events = wait_for(&runner.store, session_id, "agent_message", 1).await;
        let received_text = events.iter().find(|e| e.kind == "agent_message").unwrap().payload["text"].as_str().unwrap();
        let parsed: serde_json::Value = serde_json::from_str(received_text).unwrap();
        assert_eq!(parsed["prompt"], format!("{LANGUAGE_INSTRUCTION}\n\n{prompt_raw}"));
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

#[test]
fn adr0020_chat_whitespace_survives_initial_and_concise_follow_up() {
    // [ADR-0020.D1] [ADR-0020.D2] The agent receives the exact user text on both turns.
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, _, _, mut task) = setup();
        runner.registry.lock().unwrap().running.clear();
        runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id]).unwrap();
        runner.launch = Arc::new(|_| Some(launch("multi_turn_inspect")));
        let initial = " \n  First @file  \n";
        task.title = initial.into();
        session::propose(&runner.store, session_id, vec![task]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        runner.start(session_id).unwrap();
        tokio::time::timeout(Duration::from_secs(5), async { loop {
            if runner.plan(session_id).unwrap().unwrap().tasks[0].status == "review" { break; }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }}).await.unwrap();
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        let first = events.iter().find(|e| e.kind == "agent_message").unwrap().payload["text"].as_str().unwrap();
        let first: serde_json::Value = serde_json::from_str(first).unwrap();
        assert_eq!(first["prompt"], format!("{LANGUAGE_INSTRUCTION}\n\n{initial}"));

        runner.store.set_session_concise(session_id, true).unwrap();
        let follow_up = "\tFollow-up\n  keep indentation  \n";
        runner.send(session_id, "task", follow_up.into()).unwrap();
        tokio::time::timeout(Duration::from_secs(5), async { loop {
            let events = runner.store.events(session_id, 0, 1000).unwrap();
            if events.iter().filter(|e| e.kind == "agent_message").count() >= 2 { break; }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }}).await.unwrap();
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        let second = events.iter().filter(|e| e.kind == "agent_message").nth(1).unwrap().payload["text"].as_str().unwrap();
        let second: serde_json::Value = serde_json::from_str(second).unwrap();
        assert_eq!(second["prompt"], format!("{LANGUAGE_INSTRUCTION}\nKeep replies short and direct. Do not describe the repository or your tools unless asked.\n\n{follow_up}"));
        runner.shutdown();
    });
}

#[test]
fn adr0020_multi_task_and_task_with_files_keep_wrapper() {
    // [ADR-0020.D1] a two-task plan and a task with files keep the Goal/Files/Worktree wrapper
    tauri::async_runtime::block_on(async {
        // Case 1: Multi-task plan (2 tasks) without files still uses wrapper
        {
            let (runner, session_id, control, stop, task1) = setup();
            let task2 = PlanTask { id: "task2".into(), title: "Second".into(), team: "".into(), pinned: false, prompt: None, base_branch: None, start_commit: None, harness: "fake".into(), model: None, effort: None, worktree: false, files: vec![], dependencies: vec![], estimated_tokens: None, status: "queued".into() };
            session::propose(&runner.store, session_id, vec![task1.clone(), task2]).unwrap();
            session::approve(&runner.store, session_id, 1).unwrap();
            let worker = runner.clone();
            let cwd = std::env::temp_dir().to_string_lossy().into_owned();
            let task1_run = task1.clone();
            let cwd_run = cwd.clone();
            let handle = tauri::async_runtime::spawn(async move { worker.execute(session_id, &task1_run, &cwd_run, control, stop, launch("inspect"), Duration::from_secs(5)).await });
            let events = wait_for(&runner.store, session_id, "agent_message", 1).await;
            let received = events.iter().find(|e| e.kind == "agent_message").unwrap().payload["text"].as_str().unwrap();
            let parsed: serde_json::Value = serde_json::from_str(received).unwrap();
            let prompt = parsed["prompt"].as_str().unwrap();
            assert!(prompt.starts_with(&format!("{LANGUAGE_INSTRUCTION}\n\nGoal: {}\n", task1.title)));
            let expected_cwd = std::path::Path::new(&cwd).canonicalize().unwrap();
            assert!(prompt.contains(&format!("Worktree: {}", expected_cwd.display())));
            runner.stop(session_id, "task").unwrap();
            assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
        }
        // Case 2: Single-task plan but with files keeps wrapper
        {
            let (runner, session_id, control, stop, mut task) = setup();
            task.files = vec!["README.md".into()];
            session::propose(&runner.store, session_id, vec![task.clone()]).unwrap();
            session::approve(&runner.store, session_id, 1).unwrap();
            let worker = runner.clone();
            let cwd = std::env::temp_dir().to_string_lossy().into_owned();
            let task_run = task.clone();
            let cwd_run = cwd.clone();
            let handle = tauri::async_runtime::spawn(async move { worker.execute(session_id, &task_run, &cwd_run, control, stop, launch("inspect"), Duration::from_secs(5)).await });
            let events = wait_for(&runner.store, session_id, "agent_message", 1).await;
            let received = events.iter().find(|e| e.kind == "agent_message").unwrap().payload["text"].as_str().unwrap();
            let parsed: serde_json::Value = serde_json::from_str(received).unwrap();
            let prompt = parsed["prompt"].as_str().unwrap();
            assert!(prompt.starts_with(&format!("{LANGUAGE_INSTRUCTION}\n\nGoal: {}\n", task.title)));
            assert!(prompt.contains("Files:\n- README.md"));
            let expected_cwd = std::path::Path::new(&cwd).canonicalize().unwrap();
            assert!(prompt.contains(&format!("Worktree: {}", expected_cwd.display())));
            runner.stop(session_id, "task").unwrap();
            assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
        }
    });
}

#[test]
fn adr0020_concise_replies_prepends_instruction_and_toggling_applies_dynamically() {
    // [ADR-0020.D2] with the setting on the agent receives the line plus blank line plus text, for the first prompt and for a follow-up
    // [ADR-0020.D2] toggling off stops it
    // [ADR-0020.D2] the user_message event contains only the typed text
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, _, _, task) = setup();
        runner.registry.lock().unwrap().running.clear();
        runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id]).unwrap();
        runner.launch = Arc::new(|_| Some(launch("multi_turn_inspect")));

        // Enable concise replies
        runner.store.set_session_concise(session_id, true).unwrap();
        assert!(runner.store.session_concise(session_id).unwrap());

        let mut task = task;
        task.title = "First question".into();
        session::propose(&runner.store, session_id, vec![task]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        assert_eq!(runner.start(session_id).unwrap(), ["task"]);

        // Wait for first turn to hit review
        tokio::time::timeout(Duration::from_secs(5), async { loop {
            if runner.plan(session_id).unwrap().unwrap().tasks[0].status == "review" { break; }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }}).await.unwrap();

        let events = runner.store.events(session_id, 0, 1000).unwrap();
        let user_msgs: Vec<_> = events.iter().filter(|e| e.kind == "user_message").collect();
        assert_eq!(user_msgs.len(), 1);
        // [ADR-0020.D2] the user_message event contains only the typed text
        assert_eq!(user_msgs[0].payload["text"], "First question");

        let agent_msg1 = events.iter().find(|e| e.kind == "agent_message").unwrap().payload["text"].as_str().unwrap();
        let parsed1: serde_json::Value = serde_json::from_str(agent_msg1).unwrap();
        let prompt1 = parsed1["prompt"].as_str().unwrap();
        // [ADR-0020.D2] agent receives instruction line plus blank line plus text on first prompt
        assert_eq!(prompt1, format!("{LANGUAGE_INSTRUCTION}\nKeep replies short and direct. Do not describe the repository or your tools unless asked.\n\nFirst question"));

        // Send follow-up while concise is still on
        runner.send(session_id, "task", "Second question".into()).unwrap();

        tokio::time::timeout(Duration::from_secs(5), async { loop {
            let events = runner.store.events(session_id, 0, 1000).unwrap();
            if events.iter().filter(|e| e.kind == "agent_message").count() >= 2 {
                let plan = runner.plan(session_id).unwrap().unwrap();
                if plan.tasks[0].status == "review" { break; }
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }}).await.unwrap();

        let events = runner.store.events(session_id, 0, 1000).unwrap();
        let user_msgs: Vec<_> = events.iter().filter(|e| e.kind == "user_message").collect();
        assert_eq!(user_msgs.len(), 2);
        assert_eq!(user_msgs[1].payload["text"], "Second question");

        let agent_msgs: Vec<_> = events.iter().filter(|e| e.kind == "agent_message").collect();
        let parsed2: serde_json::Value = serde_json::from_str(agent_msgs[1].payload["text"].as_str().unwrap()).unwrap();
        let prompt2 = parsed2["prompt"].as_str().unwrap();
        // [ADR-0020.D2] follow up prompt also receives instruction line
        assert_eq!(prompt2, format!("{LANGUAGE_INSTRUCTION}\nKeep replies short and direct. Do not describe the repository or your tools unless asked.\n\nSecond question"));

        // Now toggle concise replies OFF dynamically mid-session
        runner.store.set_session_concise(session_id, false).unwrap();
        assert!(!runner.store.session_concise(session_id).unwrap());

        // Send third question
        runner.send(session_id, "task", "Third question".into()).unwrap();

        tokio::time::timeout(Duration::from_secs(5), async { loop {
            let events = runner.store.events(session_id, 0, 1000).unwrap();
            if events.iter().filter(|e| e.kind == "agent_message").count() >= 3 {
                let plan = runner.plan(session_id).unwrap().unwrap();
                if plan.tasks[0].status == "review" { break; }
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }}).await.unwrap();

        let events = runner.store.events(session_id, 0, 1000).unwrap();
        let user_msgs: Vec<_> = events.iter().filter(|e| e.kind == "user_message").collect();
        assert_eq!(user_msgs.len(), 3);
        assert_eq!(user_msgs[2].payload["text"], "Third question");

        let agent_msgs: Vec<_> = events.iter().filter(|e| e.kind == "agent_message").collect();
        let parsed3: serde_json::Value = serde_json::from_str(agent_msgs[2].payload["text"].as_str().unwrap()).unwrap();
        let prompt3 = parsed3["prompt"].as_str().unwrap();
        // [ADR-0020.D2] toggling off stops it
        assert_eq!(prompt3, format!("{LANGUAGE_INSTRUCTION}\n\nThird question"));

        runner.shutdown();
    });
}

// [ADR-0022.D1] Routed effort is applied before prompting only when advertised.
#[test]
fn routed_effort_applies_or_logs_unavailable() {
    tauri::async_runtime::block_on(async {
        for (desired, expected) in [("xhigh", true), ("unknown", false)] {
            let (runner, session_id, control, stop, mut task) = setup();
            task.effort = Some(desired.into());
            let worker = runner.clone();
            let cwd = std::env::temp_dir().to_string_lossy().into_owned();
            let handle = tauri::async_runtime::spawn(async move {
                worker.execute(session_id, &task, &cwd, control, stop, launch("effort_inspect"), Duration::from_secs(5)).await
            });
            let events = wait_for(&runner.store, session_id, "agent_message", 1).await;
            let msg = events.iter().find(|e| e.kind == "agent_message").unwrap();
            let parsed: serde_json::Value = serde_json::from_str(msg.payload["text"].as_str().unwrap()).unwrap();
            if expected {
                assert_eq!(parsed["selected_model"], desired);
                assert_eq!(parsed["call_order"], json!(["set_config_option", "prompt"]));
            } else {
                assert!(parsed["selected_model"].is_null());
                assert!(events.iter().any(|event| event.kind == "agent_log" && event.payload["text"].as_str().unwrap().contains("unknown")));
            }
            runner.stop(session_id, "task").unwrap();
            assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
        }
    });
}

// [ADR-0022.D1] Live changes reject unknown values, suppress echoes and restore the initial default.
#[test]
fn live_effort_validates_and_restores_default() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("effort_inspect"), Duration::from_secs(5)).await
        });
        wait_for(&runner.store, session_id, "agent_message", 1).await;
        assert!(runner.set_effort(session_id, "task", Some("unknown")).await.is_err());
        runner.set_effort(session_id, "task", Some("xhigh")).await.unwrap();
        runner.set_effort(session_id, "task", None).await.unwrap();
        let events = wait_for(&runner.store, session_id, "session_effort_changed", 2).await;
        let changes: Vec<_> = events.iter().filter(|e| e.kind == "session_effort_changed").collect();
        assert_eq!(changes.len(), 2);
        assert_eq!(changes[0].payload["current"], "xhigh");
        assert!(changes[1].payload["current"].is_null());
        assert_eq!(runner.store.session_effort(session_id).unwrap(), None);
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0032.D2] Resetting a live model restores the value the agent initially advertised.
#[test]
fn adr0032_reset_model_restores_agent_initial_value() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("effort_model"), Duration::from_secs(5)).await
        });
        wait_for(&runner.store, session_id, "agent_message", 1).await;
        runner.set_model(session_id, "task", "new").await.unwrap();
        runner.reset_model(session_id, "task").await.unwrap();
        assert_eq!(runner.store.session_model(session_id).unwrap(), None);
        let events = wait_for(&runner.store, session_id, "session_model_changed", 2).await;
        let changes: Vec<_> = events.iter().filter(|event| event.kind == "session_model_changed").collect();
        assert_eq!(changes.last().unwrap().payload["current"], "old");
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0021.D2] An empty response removes model choices rather than inventing a restored value.
#[test]
fn adr0021_empty_model_response_clears_selection() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("model_reset_empty"), Duration::from_secs(5)).await
        });
        wait_for(&runner.store, session_id, "agent_message", 1).await;
        runner.set_model(session_id, "task", "new").await.unwrap();
        assert!(runner.reset_model(session_id, "task").await.is_err());
        assert_eq!(runner.store.session_model(session_id).unwrap(), None);
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        let models = events.iter().filter(|event| event.kind == "session_models").last().unwrap();
        assert_eq!(models.payload["available"], json!([]));
        assert!(models.payload["current"].is_null());
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0022.D1] Changing model resets a persisted effort that the new model no longer advertises.
#[test]
fn model_change_resets_unadvertised_saved_effort() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("effort_model"), Duration::from_secs(5)).await
        });
        wait_for(&runner.store, session_id, "agent_message", 1).await;
        runner.store.set_session_effort(session_id, Some("xhigh")).unwrap();
        runner.set_model(session_id, "task", "new").await.unwrap();
        assert_eq!(runner.store.session_effort(session_id).unwrap(), None);
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        assert!(events.iter().any(|e| e.kind == "session_effort_changed" && e.payload["current"].is_null()));
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0022.D1] A model change that removes thought level publishes one removal and resets saved effort once.
#[test]
fn model_change_removes_effort_catalog_and_resets_saved_effort() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("effort_model_remove"), Duration::from_secs(5)).await
        });
        wait_for(&runner.store, session_id, "agent_message", 1).await;
        runner.store.set_session_effort(session_id, Some("xhigh")).unwrap();
        runner.set_model(session_id, "task", "new").await.unwrap();
        assert_eq!(runner.store.session_effort(session_id).unwrap(), None);
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        let removals: Vec<_> = events.iter().filter(|e| e.kind == "session_efforts" && e.payload["configId"].is_null()).collect();
        assert_eq!(removals.len(), 1);
        assert_eq!(removals[0].payload, json!({"plan_task_id": "task", "configId": null, "kind": null, "available": [], "current": null}));
        let changes: Vec<_> = events.iter().filter(|e| e.kind == "session_effort_changed").collect();
        assert_eq!(changes.len(), 1);
        assert_eq!(changes[0].payload["current"], serde_json::Value::Null);
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0022.D1] After a model change that changes the agent's default effort, clearing a live effort restores the new default or no-ops when none applied.
#[test]
fn model_change_updates_default_effort_restored_on_clear() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let worker_control = control.clone();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, worker_control, stop, launch("effort_model_default"), Duration::from_secs(5)).await
        });
        wait_for(&runner.store, session_id, "agent_message", 1).await;

        // When no live effort was applied, clearing is a no-op
        assert!(runner.set_effort(session_id, "task", None).await.is_ok());
        let events_before = runner.store.events(session_id, 0, 1000).unwrap();
        assert!(!events_before.iter().any(|e| e.kind == "session_effort_changed"));

        // Switch to model "new", which advertises "xhigh" as the new default
        runner.set_model(session_id, "task", "new").await.unwrap();
        {
            let active = control.active_session.lock().unwrap();
            let session = active.as_ref().unwrap();
            assert_eq!(session.initial_effort.as_deref(), Some("xhigh"));
        }

        // Apply live effort "minimal"
        runner.set_effort(session_id, "task", Some("minimal")).await.unwrap();

        // Clear live effort: restores the new default "xhigh"
        runner.set_effort(session_id, "task", None).await.unwrap();
        assert_eq!(runner.store.session_effort(session_id).unwrap(), None);
        {
            let active = control.active_session.lock().unwrap();
            let session = active.as_ref().unwrap();
            assert_eq!(session.initial_effort.as_deref(), Some("xhigh"));
            assert_eq!(session.effort.as_ref().and_then(|e| e.current.as_deref()), Some("xhigh"));
            assert!(!session.effort_applied);
        }

        let events = runner.store.events(session_id, 0, 1000).unwrap();
        let changes: Vec<_> = events.iter().filter(|e| e.kind == "session_effort_changed").collect();
        assert_eq!(changes.len(), 3);
        assert_eq!(changes[0].payload["current"], "xhigh");
        assert_eq!(changes[1].payload["current"], "minimal");
        assert!(changes[2].payload["current"].is_null());

        // Clearing again when none is applied is a no-op
        assert!(runner.set_effort(session_id, "task", None).await.is_ok());
        let events_after = runner.store.events(session_id, 0, 1000).unwrap();
        assert_eq!(events_after.iter().filter(|e| e.kind == "session_effort_changed").count(), 3);

        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0022.D1] The title session ignores the foreground session's stored effort.
#[test]
fn title_session_ignores_session_effort() {
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, control, stop, task) = setup();
        runner.store.set_session_effort(session_id, Some("xhigh")).unwrap();
        let title = Arc::new(Mutex::new(None));
        let captured = title.clone();
        runner.title_emit = Arc::new(move |_, value| { *captured.lock().unwrap() = Some(value.to_string()); });
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("effort_title"), Duration::from_secs(5)).await
        });
        tokio::time::timeout(Duration::from_secs(5), async { loop {
            if title.lock().unwrap().is_some() { break; }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }}).await.unwrap();
        assert_eq!(title.lock().unwrap().as_deref(), Some("Title effort default"));
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0021.D2] Selected model is applied with set_config_option before the first prompt.
#[test]
fn adr0021_model_applied_before_first_prompt() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, mut task) = setup();
        task.model = Some("gpt-4o".into());
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let task_clone = task.clone();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task_clone, &cwd, control, stop, launch("model_inspect"), Duration::from_secs(5)).await
        });

        let events = wait_for(&runner.store, session_id, "agent_message", 1).await;
        let msg = events.iter().find(|e| e.kind == "agent_message").unwrap();
        let parsed: serde_json::Value = serde_json::from_str(msg.payload["text"].as_str().unwrap()).unwrap();
        assert_eq!(parsed["selected_model"], "gpt-4o");
        let order: Vec<&str> = parsed["call_order"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
        assert_eq!(order, vec!["set_config_option", "prompt"]);

        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0021.D2] Unadvertised or unknown desired model leaves default active and logs agent_log.
#[test]
fn adr0021_unadvertised_or_unknown_desired_model_leaves_default_and_logs() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, mut task) = setup();
        task.model = Some("nonexistent-model-xyz".into());
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let task_clone = task.clone();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task_clone, &cwd, control, stop, launch("model_inspect"), Duration::from_secs(5)).await
        });

        let events = wait_for(&runner.store, session_id, "agent_message", 1).await;
        let msg = events.iter().find(|e| e.kind == "agent_message").unwrap();
        let parsed: serde_json::Value = serde_json::from_str(msg.payload["text"].as_str().unwrap()).unwrap();
        // The agent never received a set_config_option call for nonexistent-model-xyz
        assert_eq!(parsed["selected_model"], serde_json::Value::Null);
        let all_events = runner.store.events(session_id, 0, 1000).unwrap();
        assert!(all_events.iter().any(|e| e.kind == "agent_log" && e.payload["text"].as_str().unwrap().contains("Desired model nonexistent-model-xyz is not available")));

        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0021.D2] runner_set_model rejects unadvertised ids and updates sessions.model + emits session_model_changed.
#[test]
fn adr0021_runner_set_model_validates_and_updates_and_emits_event() {
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, _, _, mut task) = setup();
        runner.registry.lock().unwrap().running.clear();
        task.status = "queued".into();
        runner.store.connection().unwrap().execute(
            "UPDATE sessions SET workspace_path = ?1 WHERE id = ?2",
            rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id],
        ).unwrap();
        runner.launch = Arc::new(|_| Some(launch("models")));
        session::propose(&runner.store, session_id, vec![task]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        runner.start(session_id).unwrap();

        tokio::time::timeout(Duration::from_secs(5), async { loop {
            let plan = runner.plan(session_id).unwrap().unwrap();
            if plan.tasks[0].status == "review" { break; }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }}).await.unwrap();

        // Setting an invalid model must fail
        let err = runner.set_model(session_id, "task", "invalid-id-xyz").await;
        assert!(err.is_err(), "expected error for unadvertised model");

        // Setting an advertised model must succeed, update sessions.model, and emit session_model_changed
        runner.set_model(session_id, "task", "claude-3-5-haiku-latest").await.unwrap();
        assert_eq!(runner.store.session_model(session_id).unwrap(), Some("claude-3-5-haiku-latest".into()));

        let events = runner.store.events(session_id, 0, 1000).unwrap();
        assert!(events.iter().any(|e| e.kind == "session_model_changed" && e.payload["current"] == "claude-3-5-haiku-latest"));

        runner.shutdown();
    });
}

// [ADR-0021.D2] Title session selection is unaffected by sessions.model.
#[test]
fn adr0021_title_session_unaffected_by_sessions_model() {
    tauri::async_runtime::block_on(async {
        let captured_title = Arc::new(Mutex::new(None));
        let cap = captured_title.clone();
        let store = Store::open(":memory:").unwrap();
        let session_id = store.create_session("active").unwrap();
        // Persist a user chat model in the session
        store.set_session_model(session_id, Some("gpt-4o")).unwrap();
        store.connection().unwrap().execute(
            "UPDATE sessions SET workspace_path = ?1 WHERE id = ?2",
            rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id],
        ).unwrap();

        let mut runner = Runner::with_emitters(store.clone(), Arc::new(|_, _| {}), Arc::new(move |_, title| {
            *cap.lock().unwrap() = Some(title.to_string());
        }));
        runner.launch = Arc::new(|_| Some(launch("models")));
        let task = PlanTask {
            id: "task".into(),
            title: "Write an algorithm".into(),
            team: "".into(),
            pinned: false, prompt: None, base_branch: None, start_commit: None,
            harness: "claude-code".into(),
            model: Some("gpt-4o".into()),
            effort: None,
            worktree: false,
            files: vec![],
            dependencies: vec![],
            estimated_tokens: None,
            status: "queued".into(),
        };
        session::propose(&runner.store, session_id, vec![task]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        runner.start(session_id).unwrap();

        tokio::time::timeout(Duration::from_secs(5), async { loop {
            if captured_title.lock().unwrap().is_some() { break; }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }}).await.unwrap();

        let title = captured_title.lock().unwrap().clone().unwrap();
        // For claude-code harness, title session must still pick haiku, not gpt-4o from sessions.model
        assert!(title.contains("claude-3-5-haiku-latest"), "title should have haiku, got {title}");
        assert_eq!(runner.store.session_model(session_id).unwrap(), Some("gpt-4o".into()));
        let control = runner.control(session_id, "task").unwrap();
        let main_model = control.active_session.lock().unwrap().as_ref().and_then(|a| a.current_model.clone());
        assert_eq!(main_model, Some("gpt-4o".into()));
        runner.shutdown();
    });
}

// [ADR-0021.D2] ConfigOptionUpdate arriving during set_config_option updates ActiveSession and yields single event.
#[test]
fn adr0021_config_option_update_during_set_model_deduplicates_event() {
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, _, _, mut task) = setup();
        runner.registry.lock().unwrap().running.clear();
        task.status = "queued".into();
        runner.store.connection().unwrap().execute(
            "UPDATE sessions SET workspace_path = ?1 WHERE id = ?2",
            rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id],
        ).unwrap();
        runner.launch = Arc::new(|_| Some(launch("model_update")));
        session::propose(&runner.store, session_id, vec![task]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        runner.start(session_id).unwrap();

        tokio::time::timeout(Duration::from_secs(5), async { loop {
            let plan = runner.plan(session_id).unwrap().unwrap();
            if plan.tasks[0].status == "review" { break; }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }}).await.unwrap();

        runner.set_model(session_id, "task", "claude-3-5-haiku-latest").await.unwrap();

        tokio::time::sleep(Duration::from_millis(50)).await;
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        // ActiveSession should reflect updated model from ConfigOptionUpdate
        let control = runner.control(session_id, "task").unwrap();
        let current_active = control.active_session.lock().unwrap().as_ref().and_then(|a| a.current_model.clone());
        assert_eq!(current_active, Some("updated-model".into()));

        // session_model_changed events for updated-model should be emitted exactly once
        let change_events: Vec<_> = events.iter().filter(|e| e.kind == "session_model_changed" && e.payload["current"] == "updated-model").collect();
        assert_eq!(change_events.len(), 1);

        runner.shutdown();
    });
}

fn insert_team(store: &Store, id: &str, steps: &[(&str, Option<&str>)]) {
    let conn = store.connection().unwrap();
    conn.execute("INSERT INTO teams (id, name, role) VALUES (?1, ?1, 'orchestrator')", [id]).unwrap();
    for (position, (harness, model)) in steps.iter().enumerate() {
        conn.execute("INSERT INTO team_steps (team_id, position, harness, model) VALUES (?1, ?2, ?3, ?4)", rusqlite::params![id, position as i64, harness, model]).unwrap();
    }
}

// [ADR-0011.D1] Missing launch specs are skipped in order and each switch is recorded.
#[test]
fn team_chain_skips_unrunnable_steps_in_order() {
    tauri::async_runtime::block_on(async {
        let (mut runner, session, control, stop, mut task) = setup();
        insert_team(&runner.store, "ordered", &[("missing-a", Some("a")), ("missing-b", Some("b")), ("last", Some("c"))]);
        task.team = "ordered".into();
        let calls = Arc::new(Mutex::new(Vec::new()));
        let seen = calls.clone();
        runner.launch = Arc::new(move |id| { seen.lock().unwrap().push(id.to_owned()); if id == "last" { Some(launch("max_tokens")) } else { None } });
        let result = runner.run_task_attempts(session, &task, std::env::temp_dir().to_str().unwrap(), control, stop).await.unwrap();
        assert_eq!(result, ("failed", Some("max_tokens".into())));
        assert_eq!(*calls.lock().unwrap(), ["missing-a", "missing-b", "last"]);
        let events = runner.store.events(session, 0, 1000).unwrap();
        let switches: Vec<_> = events.iter().filter(|event| event.kind == "team_fallback").collect();
        assert_eq!(switches.len(), 2);
        assert_eq!(switches[0].payload["from"], "missing-a/a");
        assert_eq!(switches[0].payload["to"], "missing-b/b");
        assert_eq!(switches[0].payload["reason"], "harness is not runnable");
        assert_eq!(switches[1].payload["to"], "last/c");
    });
}

// [ADR-0011.D1] Authentication failures switch to the next step with the observed reason.
#[test]
fn team_chain_falls_back_on_authentication_failure() {
    tauri::async_runtime::block_on(async {
        let (mut runner, session, control, stop, mut task) = setup();
        insert_team(&runner.store, "auth-team", &[("first", Some("one")), ("second", Some("two"))]);
        task.team = "auth-team".into();
        runner.launch = Arc::new(|id| Some(launch(if id == "first" { "auth_required" } else { "max_tokens" })));
        let result = runner.run_task_attempts(session, &task, std::env::temp_dir().to_str().unwrap(), control, stop).await.unwrap();
        assert_eq!(result, ("failed", Some("max_tokens".into())));
        let events = runner.store.events(session, 0, 1000).unwrap();
        let fallback = events.iter().find(|event| event.kind == "team_fallback").unwrap();
        assert_eq!(fallback.payload["from"], "first/one");
        assert_eq!(fallback.payload["to"], "second/two");
        assert_eq!(fallback.payload["reason"], "authentication_required");
        assert_eq!(events.iter().filter(|event| event.kind == "user_message").count(), 1);
    });
}

// [ADR-0011.D1] Output from an attempt prevents replay, and its selected team model is applied.
#[test]
fn team_chain_never_replays_after_output() {
    tauri::async_runtime::block_on(async {
        let (mut runner, session, control, stop, mut task) = setup();
        insert_team(&runner.store, "output", &[("first", Some("gpt-4o")), ("second", None)]);
        task.team = "output".into();
        let calls = Arc::new(Mutex::new(Vec::new()));
        let seen = calls.clone();
        runner.launch = Arc::new(move |id| { seen.lock().unwrap().push(id.to_owned()); Some(launch("team_model_crash")) });
        let result = runner.run_task_attempts(session, &task, std::env::temp_dir().to_str().unwrap(), control, stop).await.unwrap();
        assert_eq!(result, ("failed", Some("process_exited".into())));
        assert_eq!(*calls.lock().unwrap(), ["first"]);
        let events = runner.store.events(session, 0, 1000).unwrap();
        assert!(!events.iter().any(|event| event.kind == "team_fallback"));
        let output = events.iter().find(|event| event.kind == "agent_message").unwrap();
        let text: serde_json::Value = serde_json::from_str(output.payload["text"].as_str().unwrap()).unwrap();
        assert_eq!(text["selected_model"], "gpt-4o");
    });
}

// [ADR-0011.D1] Exhaustion returns the last observed reason, not the first.
#[test]
fn team_chain_exhaustion_returns_last_reason() {
    tauri::async_runtime::block_on(async {
        let (mut runner, session, control, stop, mut task) = setup();
        insert_team(&runner.store, "exhausted", &[("first", None), ("missing", None)]);
        task.team = "exhausted".into();
        runner.launch = Arc::new(|id| if id == "first" { Some(launch("auth_required")) } else { None });
        let error = runner.run_task_attempts(session, &task, std::env::temp_dir().to_str().unwrap(), control, stop).await.unwrap_err();
        assert_eq!(error, "harness is not runnable");
        // [ADR-0030.D2] The final skipped step is recorded even with no subsequent fallback.
        let events = runner.store.events(session, 0, 1000).unwrap();
        let last = events.iter().filter(|event| event.kind == "team_step").last().unwrap();
        assert_eq!(last.payload["team_id"], "exhausted");
        assert_eq!(last.payload["step_index"], 1);
        assert_eq!(last.payload["status"], "skipped");
        assert_eq!(last.payload["reason"], "harness is not runnable");
    });
}

// [ADR-0011.D1] Task teams override session teams; without either, the task harness is unchanged.
#[test]
fn team_resolution_respects_task_session_and_no_team() {
    tauri::async_runtime::block_on(async {
        for (task_team, session_team, expected) in [("task-team", Some("session-team"), "task-step"), ("", Some("session-team"), "session-step"), ("", None, "fake")] {
            let (mut runner, session, control, stop, mut task) = setup();
            insert_team(&runner.store, "task-team", &[("task-step", None)]);
            insert_team(&runner.store, "session-team", &[("session-step", None)]);
            runner.store.connection().unwrap().execute("UPDATE sessions SET team = ?1 WHERE id = ?2", rusqlite::params![session_team, session]).unwrap();
            task.team = task_team.into();
            let calls = Arc::new(Mutex::new(Vec::new()));
            let seen = calls.clone();
            runner.launch = Arc::new(move |id| { seen.lock().unwrap().push(id.to_owned()); Some(launch("max_tokens")) });
            assert_eq!(runner.run_task_attempts(session, &task, std::env::temp_dir().to_str().unwrap(), control, stop).await.unwrap(), ("failed", Some("max_tokens".into())));
            assert_eq!(*calls.lock().unwrap(), [expected]);
            assert!(!runner.store.events(session, 0, 1000).unwrap().iter().any(|event| event.kind == "team_fallback"));
        }
    });
}

// [ADR-0012.D1] A pinned inline harness ignores both task and session teams.
#[test]
fn pinned_route_ignores_session_team() {
    tauri::async_runtime::block_on(async {
        let (mut runner, session, control, stop, mut task) = setup();
        insert_team(&runner.store, "session-team", &[("session-step", None)]);
        runner.store.connection().unwrap().execute("UPDATE sessions SET team = ?1 WHERE id = ?2", rusqlite::params!["session-team", session]).unwrap();
        task.team = "session-team".into();
        task.pinned = true;
        let calls = Arc::new(Mutex::new(Vec::new()));
        let seen = calls.clone();
        runner.launch = Arc::new(move |id| { seen.lock().unwrap().push(id.to_owned()); Some(launch("max_tokens")) });
        assert_eq!(runner.run_task_attempts(session, &task, std::env::temp_dir().to_str().unwrap(), control, stop).await.unwrap(), ("failed", Some("max_tokens".into())));
        assert_eq!(*calls.lock().unwrap(), ["fake"]);
        assert!(!runner.store.events(session, 0, 1000).unwrap().iter().any(|event| event.kind == "team_fallback"));
        // [ADR-0030.D2] A pinned route does not fabricate team activity.
        let snapshot = runner.running_team_status().unwrap();
        assert!(snapshot.tasks.is_empty());
        assert!(snapshot.unattributed_tasks);
    });
}

// [ADR-0011.D1] A handshake timeout or process exit before output advances the chain.
#[test]
fn team_chain_retries_pre_output_timeout_and_exit() {
    tauri::async_runtime::block_on(async {
        for (scenario, reason) in [("timeout", "handshake_timeout"), ("crash", "process_exited")] {
            let (mut runner, session, control, stop, mut task) = setup();
            insert_team(&runner.store, "failures", &[("first", None), ("second", None)]);
            task.team = "failures".into();
            runner.handshake_timeout = Duration::from_millis(250);
            runner.launch = Arc::new(move |id| Some(launch(if id == "first" { scenario } else { "max_tokens" })));
            assert_eq!(runner.run_task_attempts(session, &task, std::env::temp_dir().to_str().unwrap(), control, stop).await.unwrap(), ("failed", Some("max_tokens".into())));
            let events = runner.store.events(session, 0, 1000).unwrap();
            let fallback = events.iter().find(|event| event.kind == "team_fallback").unwrap();
            assert_eq!(fallback.payload["from"], "first");
            assert_eq!(fallback.payload["to"], "second");
            assert_eq!(fallback.payload["reason"], reason);
        }
    });
}

// [ADR-0011.D1] A selected but unknown team is an error, not an implicit harness override.
#[test]
fn unknown_team_does_not_launch_task_harness() {
    tauri::async_runtime::block_on(async {
        let (mut runner, session, control, stop, mut task) = setup();
        task.team = "absent".into();
        let calls = Arc::new(Mutex::new(Vec::new()));
        let seen = calls.clone();
        runner.launch = Arc::new(move |id| { seen.lock().unwrap().push(id.to_owned()); Some(launch("max_tokens")) });
        assert!(runner.run_task_attempts(session, &task, std::env::temp_dir().to_str().unwrap(), control, stop).await.unwrap_err().contains("absent"));
        assert!(calls.lock().unwrap().is_empty());
    });
}

// [ADR-0013.D4] The updater refuses to restart the app while agent processes are alive.
#[test]
fn running_count_tracks_live_tasks_for_the_updater_guard() {
    let (runner, _session, _control, _stop, _task) = setup();
    assert_eq!(runner.running_count().unwrap(), 1);
    runner.registry.lock().unwrap().running.clear();
    assert_eq!(runner.running_count().unwrap(), 0);
}

// [ADR-0013.D4] An agent parked idle in review has no turn in flight, so it must not block the updater.
#[test]
fn running_count_ignores_agents_idle_in_review() {
    let (runner, session, _control, _stop, task) = setup();
    session::propose(&runner.store, session, vec![task]).unwrap();
    session::approve(&runner.store, session, 1).unwrap();
    runner.store.connection().unwrap().execute("UPDATE plan_tasks SET status = 'running' WHERE task_id = 'task'", []).ok();
    session::transition_at_revision(&runner.store, session, "task", "running", 1).ok();
    session::transition_at_revision(&runner.store, session, "task", "review", 1).unwrap();
    assert_eq!(runner.running_count().unwrap(), 0);
}

// [ADR-0013.D4] macOS relaunch resolves the `.app` bundle root so LaunchServices reuses the pinned Dock tile.
#[test]
fn macos_bundle_root_resolves_only_app_bundles() {
    assert_eq!(
        macos_bundle_root(std::path::Path::new("/Applications/bentobox.app/Contents/MacOS/bentobox")),
        Some(PathBuf::from("/Applications/bentobox.app"))
    );
    assert_eq!(macos_bundle_root(std::path::Path::new("/tmp/target/debug/bentobox")), None);
    assert_eq!(macos_bundle_root(std::path::Path::new("/Applications/bentobox.app/bentobox")), None);
}

#[cfg(target_os = "macos")]
#[test]
fn macos_relaunch_script_opens_without_new_instance_flag() {
    assert!(MACOS_RELAUNCH_SCRIPT.contains("kill -0 \"$pid\""));
    assert!(MACOS_RELAUNCH_SCRIPT.contains("/usr/bin/open \"$bundle\""));
    assert!(!MACOS_RELAUNCH_SCRIPT.contains("open -n"));
    assert!(!MACOS_RELAUNCH_SCRIPT.contains(" -n "));
}

// [ADR-0022.D3] A non-select mode config must not hide a later advertised mode selector.
#[test]
fn adr0022_mode_selector_follows_unusable_mode_config() {
    let configs: Vec<SessionConfigOption> = serde_json::from_value(json!([
        {"id":"flag","name":"Flag","category":"mode","type":"boolean","currentValue":false},
        {"id":"mode","name":"Mode","category":"mode","type":"select","currentValue":"ask","options":[{"value":"ask","name":"Ask"},{"value":"code","name":"Code"}]}
    ])).unwrap();
    let (id, modes, current) = find_mode_config(&configs).expect("advertised selector");
    assert_eq!(id.0.as_ref(), "mode");
    assert_eq!(current, "ask");
    assert_eq!(modes.iter().map(|mode| mode.id.0.as_ref()).collect::<Vec<_>>(), ["ask", "code"]);
}

// [ADR-0022.D3] An empty selector does not mask a later selectable mode option.
#[test]
fn adr0022_mode_selector_follows_empty_mode_config() {
    let configs: Vec<SessionConfigOption> = serde_json::from_value(json!([
        {"id":"empty","name":"Empty","category":"mode","type":"select","currentValue":"none","options":[]},
        {"id":"mode","name":"Mode","category":"mode","type":"select","currentValue":"ask","options":[{"value":"ask","name":"Ask"}]}
    ])).unwrap();
    let (id, modes, current) = find_mode_config(&configs).expect("advertised selector");
    assert_eq!(id.0.as_ref(), "mode");
    assert_eq!(current, "ask");
    assert_eq!(modes.len(), 1);
}

// [ADR-0022.D3] A boolean-only mode does not invent selector labels or automatically change the flag.
#[test]
fn adr0022_boolean_only_mode_remains_unavailable() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move {
            worker.execute(session_id, &task, &cwd, control, stop, launch("boolean_mode_only"), Duration::from_secs(5)).await
        });
        let events = wait_for(&runner.store, session_id, "agent_message", 1).await;
        assert!(events.iter().all(|event| event.kind != "session_modes"));
        let message = events.iter().find(|event| event.kind == "agent_message").unwrap();
        let payload: serde_json::Value = serde_json::from_str(message.payload["text"].as_str().unwrap()).unwrap();
        assert_eq!(payload["call_order"], json!(["prompt"]));
        assert!(runner.set_mode(session_id, "task", "true").await.is_err());
        runner.stop(session_id, "task").unwrap();
        assert_eq!(handle.await.unwrap().unwrap(), ("cancelled", None));
    });
}

// [ADR-0038.D2] Runner lock prevents discarding or removing worktrees for active tasks.
#[test]
fn runner_lock_guards_active_worktree_discard() {
    let (runner, session, _control, _stop, _task) = setup();
    let repo = std::env::current_dir().unwrap();
    runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.to_str().unwrap(), session]).unwrap();
    let res = runner.with_lock_guard_task(&repo, "task", || Ok("done"));
    assert!(res.unwrap_err().contains("active task 'task'"));

    let res_inactive = runner.with_lock_guard_task(&repo, "inactive-task", || Ok("success"));
    assert_eq!(res_inactive.unwrap(), "success");
}

#[test]
fn guarded_worktree_commands_block_only_matching_repository() { // [ADR-0038.D2]
    let (runner, session, _control, _stop, _task) = setup();
    let repo = std::env::current_dir().unwrap();
    runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.to_str().unwrap(), session]).unwrap();
    let temp = std::env::temp_dir().join(format!("bentobox-guard-{}-{:?}", std::process::id(), std::thread::current().id()));
    let other = temp.join("other");
    std::fs::create_dir_all(&other).unwrap();
    assert!(std::process::Command::new("git").args(["init", "-q"]).current_dir(&other).status().unwrap().success());

    assert!(workspace::guarded_remove(&runner, &repo, "task", &repo.join("task"), "token", true, true).unwrap_err().contains("active task"));
    assert!(workspace::guarded_discard(&runner, &repo, "task", &temp).unwrap_err().contains("active task"));
    assert!(workspace::guarded_merge(&runner, &repo, "task", "main").unwrap_err().contains("active task"));
    assert!(!workspace::guarded_remove(&runner, &other, "task", &other.join("task"), "token", true, true).unwrap_err().contains("active task"));
    std::fs::remove_dir_all(temp).unwrap();
}

#[test]
fn guarded_worktree_operation_serializes_runner_start() { // [ADR-0038.D2]
    let (runner, session_id, _control, _stop, task) = setup();
    runner.registry.lock().unwrap().running.clear();
    let repo = std::env::current_dir().unwrap();
    runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.to_str().unwrap(), session_id]).unwrap();
    session::propose(&runner.store, session_id, vec![task]).unwrap();
    session::approve(&runner.store, session_id, 1).unwrap();
    let (entered_tx, entered_rx) = std::sync::mpsc::channel();
    let (release_tx, release_rx) = std::sync::mpsc::channel();
    let (started_tx, started_rx) = std::sync::mpsc::channel();
    let (attempt_tx, attempt_rx) = std::sync::mpsc::channel();
    let guarding_runner = runner.clone();
    let guard = std::thread::spawn(move || guarding_runner.with_lock_guard_task(&repo, "task", || {
        entered_tx.send(()).unwrap();
        release_rx.recv().unwrap();
        Ok(())
    }));
    entered_rx.recv_timeout(Duration::from_secs(2)).unwrap();
    let starting_runner = runner.clone();
    let start = std::thread::spawn(move || { attempt_tx.send(()).unwrap(); started_tx.send(starting_runner.start(session_id)).unwrap(); });
    attempt_rx.recv_timeout(Duration::from_secs(2)).unwrap();
    assert!(started_rx.recv_timeout(Duration::from_millis(100)).is_err(), "runner started while worktree operation held its lock");
    release_tx.send(()).unwrap();
    guard.join().unwrap().unwrap();
    assert_eq!(started_rx.recv_timeout(Duration::from_secs(2)).unwrap().unwrap(), vec!["task"]);
    start.join().unwrap();
    runner.shutdown();
}

#[test]
fn worktree_guard_does_not_block_registry_reads() { // [ADR-0038.D2]
    let (runner, _session, _control, _stop, _task) = setup();
    let repo = std::env::current_dir().unwrap();
    let (entered_tx, entered_rx) = std::sync::mpsc::channel();
    let (release_tx, release_rx) = std::sync::mpsc::channel();
    let guard_runner = runner.clone();
    let guard = std::thread::spawn(move || guard_runner.with_lock_guard_task(&repo, "inactive", || {
        entered_tx.send(()).unwrap();
        release_rx.recv().unwrap();
        Ok(())
    }));
    entered_rx.recv_timeout(Duration::from_secs(2)).unwrap();
    let (read_tx, read_rx) = std::sync::mpsc::channel();
    let read_runner = runner.clone();
    let reader = std::thread::spawn(move || read_tx.send(read_runner.running_count()).unwrap());
    let result = read_rx.recv_timeout(Duration::from_secs(2));
    release_tx.send(()).unwrap();
    guard.join().unwrap().unwrap();
    reader.join().unwrap();
    assert!(result.unwrap().is_ok());
}

// [ADR-0027.D3] Retrying a failed follow-up replays that follow-up's text and records a retry marker.
#[test]
fn runner_retry_replays_failed_turn_and_logs_retry_event() {
    tauri::async_runtime::block_on(async {
        let (mut runner, session, _control, _, task) = setup();
        runner.store.create_task(session, "task", "failed").unwrap();
        session::propose(&runner.store, session, vec![task]).unwrap();
        session::approve(&runner.store, session, 1).unwrap();
        session::transition(&runner.store, session, "task", "running").unwrap();
        assert!(runner.retry(session, "task").is_err(), "retry rejects a running task");
        session::transition(&runner.store, session, "task", "failed").unwrap();
        let writer = EventWriter::new(runner.store.clone(), session, "task".into(), runner.emit.clone());
        writer.append("user_message", json!({"text": "Do the task"})).unwrap();
        writer.append("handoff", json!({"handoff": {"goal": "Do the task"}})).unwrap();
        writer.append("agent_message", json!({"text": "First answer"})).unwrap();
        writer.append("user_message", json!({"text": "Failed attempt prompt"})).unwrap();
        writer.append("task_state", json!({"status": "failed", "reason": "error"})).unwrap();
        runner.registry.lock().unwrap().running.clear();
        runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session]).unwrap();
        runner.launch = Arc::new(|_| Some(launch("inspect")));
        runner.retry(session, "task").unwrap();
        assert!(runner.retry(session, "task").is_err());
        let events = wait_for(&runner.store, session, "agent_message", 2).await;
        assert!(events.iter().any(|e| e.kind == "retry" && e.payload["text"] == "Failed attempt prompt"));
        assert_eq!(events.iter().filter(|e| e.kind == "user_message").count(), 2);
        assert_eq!(events.iter().filter(|e| e.kind == "handoff").count(), 1);
        let response = events.iter().rev().find(|e| e.kind == "agent_message").unwrap();
        let observed: serde_json::Value = serde_json::from_str(response.payload["text"].as_str().unwrap()).unwrap();
        assert_eq!(observed["prompt"], format!("{LANGUAGE_INSTRUCTION}\n\nFailed attempt prompt"));
    });
}

// [ADR-0027.D3] Retrying the failed first turn keeps the Goal/Files/Worktree prompt and does not append another handoff.
#[test]
fn retried_first_turn_keeps_wrapper_and_single_handoff() {
    tauri::async_runtime::block_on(async {
        let (mut runner, session, _control, _, mut task) = setup();
        task.files = vec!["src/a.rs".into()];
        runner.store.create_task(session, "task", "failed").unwrap();
        session::propose(&runner.store, session, vec![task]).unwrap();
        session::approve(&runner.store, session, 1).unwrap();
        session::transition(&runner.store, session, "task", "running").unwrap();
        session::record_start_commit(&runner.store, session, "task", 1, "trusted-start").unwrap();
        session::transition(&runner.store, session, "task", "failed").unwrap();
        let writer = EventWriter::new(runner.store.clone(), session, "task".into(), runner.emit.clone());
        writer.append("user_message", json!({"text": "Do the task"})).unwrap();
        writer.append("handoff", json!({"handoff": {"goal": "Do the task", "files": [{"path": "src/a.rs"}]}})).unwrap();
        writer.append("task_state", json!({"status": "failed", "reason": "error"})).unwrap();
        runner.registry.lock().unwrap().running.clear();
        let cwd = std::env::temp_dir().to_string_lossy().to_string();
        runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![cwd, session]).unwrap();
        runner.launch = Arc::new(|_| Some(launch("inspect")));
        runner.retry(session, "task").unwrap();
        let events = wait_for(&runner.store, session, "agent_message", 1).await;
        assert_eq!(current_plan(&runner.store, session).tasks[0].start_commit.as_deref(), Some("trusted-start"));
        assert_eq!(events.iter().filter(|e| e.kind == "retry").count(), 1);
        assert_eq!(events.iter().filter(|e| e.kind == "user_message").count(), 1);
        assert_eq!(events.iter().filter(|e| e.kind == "handoff").count(), 1);
        let response = events.iter().find(|e| e.kind == "agent_message").unwrap();
        let observed: serde_json::Value = serde_json::from_str(response.payload["text"].as_str().unwrap()).unwrap();
        let prompt = observed["prompt"].as_str().unwrap();
        assert!(prompt.starts_with(&format!("{LANGUAGE_INSTRUCTION}\n\nGoal: Do the task\n")), "retry kept the Goal wrapper: {prompt}");
        assert!(prompt.contains("\nFiles:\n- src/a.rs\n"), "retry kept the file list: {prompt}");
        assert!(prompt.contains("\nWorktree: "), "retry kept the worktree line: {prompt}");
    });
}

#[test]
fn retry_marker_failure_rolls_back_task_transition() { // [ADR-0027.D3]
    let (runner, session, _control, _, task) = setup();
    session::propose(&runner.store, session, vec![task]).unwrap();
    session::approve(&runner.store, session, 1).unwrap();
    session::transition(&runner.store, session, "task", "running").unwrap();
    session::transition(&runner.store, session, "task", "failed").unwrap();
    let writer = EventWriter::new(runner.store.clone(), session, "task".into(), runner.emit.clone());
    writer.append("user_message", json!({"text": "follow up"})).unwrap();
    writer.append("task_state", json!({"status": "failed"})).unwrap();
    runner.registry.lock().unwrap().running.clear();
    runner.store.connection().unwrap().execute_batch("CREATE TRIGGER reject_retry BEFORE INSERT ON events WHEN NEW.kind = 'retry' BEGIN SELECT RAISE(ABORT, 'retry rejected'); END;").unwrap();
    assert!(runner.retry(session, "task").is_err());
    assert_eq!(runner.plan(session).unwrap().unwrap().tasks[0].status, "failed");
    assert!(!runner.store.events(session, 0, 100).unwrap().iter().any(|event| event.kind == "retry"));
}

fn orchestrator_fixture(scenario: &'static str) -> (PathBuf, Store, Runner, i64) {
    let root = std::env::temp_dir().join(format!("bentobox-orch-{scenario}-{}-{:?}", std::process::id(), std::thread::current().id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).unwrap();
    for args in [vec!["init", "-q"], vec!["config", "user.email", "test@example.invalid"], vec!["config", "user.name", "Test"], vec!["commit", "--allow-empty", "-qm", "initial"]] {
        assert!(std::process::Command::new("git").args(args).current_dir(&root).status().unwrap().success());
    }
    let store = Store::open(":memory:").unwrap();
    let session_id = store.create_session("active").unwrap();
    store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![root.to_string_lossy().to_string(), session_id]).unwrap();
    store.set_session_harness(session_id, Some("codex")).unwrap();
    let mut runner = Runner::with_emitter(store.clone(), Arc::new(|_, _| {}));
    runner.launch = Arc::new(move |_| Some(launch(scenario)));
    let (_, _, _, _, mut task) = setup();
    task.id = "a".into();
    task.harness = "claude".into();
    task.pinned = true;
    task.status = "queued".into();
    session::propose(&store, session_id, vec![task]).unwrap();
    (root, store, runner, session_id)
}

fn current_plan(store: &Store, session_id: i64) -> Plan {
    serde_json::from_str::<Plan>(&store.load_plan(session_id).unwrap().unwrap()).unwrap()
}

// [ADR-0028.D3] A read-only orchestrator reply becomes the next revision; pinned assignments survive.
#[test]
fn orchestrator_reply_becomes_a_new_revision() {
    tauri::async_runtime::block_on(async {
        let (root, store, runner, session_id) = orchestrator_fixture("orch_valid");
        let plan = runner.revise_plan(session_id, current_plan(&store, session_id).tasks, "split it".into(), 1).await.unwrap();
        assert_eq!(plan.revision, 2);
        assert_eq!(plan.tasks.iter().map(|task| task.title.as_str()).collect::<Vec<_>>(), ["Revised A", "New B"]);
        assert_eq!(plan.tasks[0].harness, "claude", "pinned task keeps its harness");
        assert!(plan.tasks[0].pinned);
        assert_eq!(plan.tasks[1].harness, "codex");
        assert_eq!(plan.tasks[1].dependencies, ["a"]);
        assert!(!plan.approved);
        assert!(runner.registry.lock().unwrap().orchestrating.is_empty());
        std::fs::remove_dir_all(root).unwrap();
    });
}

// [ADR-0028.D3] Malformed orchestrator output is an error and the previous plan stays.
#[test]
fn malformed_orchestrator_output_leaves_the_plan_unchanged() {
    tauri::async_runtime::block_on(async {
        let (root, store, runner, session_id) = orchestrator_fixture("orch_malformed");
        let before = current_plan(&store, session_id);
        let error = runner.revise_plan(session_id, before.tasks.clone(), "split it".into(), 1).await.unwrap_err();
        assert!(error.contains("exactly one fenced JSON block"), "{error}");
        assert_eq!(current_plan(&store, session_id), before);
        std::fs::remove_dir_all(root).unwrap();
    });
}

// [ADR-0010.D1] The orchestrator's write permission requests are rejected through ToolPolicy.
#[test]
fn orchestrator_write_permission_is_denied() {
    tauri::async_runtime::block_on(async {
        let (root, store, runner, session_id) = orchestrator_fixture("orch_write");
        let plan = runner.revise_plan(session_id, current_plan(&store, session_id).tasks, "split it".into(), 1).await.unwrap();
        assert_eq!(plan.revision, 2);
        let events = store.events(session_id, 0, 1000).unwrap();
        assert!(events.iter().any(|event| event.kind == "agent_log" && event.payload["text"].as_str().is_some_and(|text| text.contains("denied: Edit src/main.rs"))));
        std::fs::remove_dir_all(root).unwrap();
    });
}

// [ADR-0010.D1] A workspace change during the orchestrator call fails it and keeps the previous plan.
#[test]
fn changed_workspace_snapshot_fails_the_orchestrator_call() {
    tauri::async_runtime::block_on(async {
        let (root, store, runner, session_id) = orchestrator_fixture("orch_mutate");
        let before = current_plan(&store, session_id);
        let error = runner.revise_plan(session_id, before.tasks.clone(), "split it".into(), 1).await.unwrap_err();
        assert!(error.contains("changed the workspace"), "{error}");
        assert_eq!(current_plan(&store, session_id), before);
        std::fs::remove_dir_all(root).unwrap();
    });
}

// [ADR-0028.D3] A revision that finishes after the user approved is rejected; the approved plan stays.
#[test]
fn stale_orchestrator_revision_after_approval_is_rejected() {
    tauri::async_runtime::block_on(async {
        let (root, store, runner, session_id) = orchestrator_fixture("orch_slow");
        let tasks = current_plan(&store, session_id).tasks;
        let worker = runner.clone();
        let revision = tauri::async_runtime::spawn(async move { worker.revise_plan(session_id, tasks, "split it".into(), 1).await });
        tokio::time::sleep(Duration::from_millis(300)).await;
        let approved = session::approve(&store, session_id, 1).unwrap();
        let error = revision.await.unwrap().unwrap_err();
        assert!(error.contains("before approval"), "{error}");
        assert_eq!(current_plan(&store, session_id), approved);
        std::fs::remove_dir_all(root).unwrap();
    });
}

// [ADR-0010.D1] A harness that advertises no read-only mode is refused before any prompt.
#[test]
fn orchestrator_refuses_a_harness_without_read_only_mode() {
    tauri::async_runtime::block_on(async {
        let (root, store, runner, session_id) = orchestrator_fixture("orch_nomode");
        let error = runner.revise_plan(session_id, current_plan(&store, session_id).tasks, "split it".into(), 1).await.unwrap_err();
        assert!(error.contains("no read-only mode"), "{error}");
        assert_eq!(current_plan(&store, session_id).revision, 1);
        std::fs::remove_dir_all(root).unwrap();
    });
}

fn handoff_fixture(name: &str) -> (PathBuf, PathBuf, Store, i64, PathBuf) {
    let root = std::env::temp_dir().join(format!("bentobox-handoff-{name}-{}-{:?}", std::process::id(), std::thread::current().id()));
    let _ = std::fs::remove_dir_all(&root);
    let repo = root.join("repo");
    std::fs::create_dir_all(&repo).unwrap();
    let git = |dir: &std::path::Path, args: &[&str]| assert!(std::process::Command::new("git").args(args).current_dir(dir).status().unwrap().success());
    for args in [&["init", "-q"][..], &["config", "user.email", "test@example.invalid"], &["config", "user.name", "Test"], &["commit", "--allow-empty", "-qm", "initial"]] { git(&repo, args); }
    let store = Store::open(":memory:").unwrap();
    let source = store.create_session("active").unwrap();
    store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.to_string_lossy().to_string(), source]).unwrap();
    let (_, _, _, _, mut task) = setup();
    task.id = "src".into();
    task.worktree = true;
    task.status = "queued".into();
    let plan = session::propose(&store, source, vec![task]).unwrap();
    session::approve(&store, source, 1).unwrap();
    let claim = store.worktree_claim(source, plan.revision, "src", true).unwrap().unwrap();
    let worktree = PathBuf::from(workspace::create_claimed(&repo, "src", "HEAD", None, 10, &[], &claim).unwrap().unwrap().worktree.path).canonicalize().unwrap();
    store.establish_worktree_claim(source, plan.revision, "src", &claim).unwrap();
    std::fs::write(worktree.join("lib.txt"), "source work\n").unwrap();
    git(&worktree, &["add", "lib.txt"]);
    git(&worktree, &["commit", "-qm", "source work"]);
    session::transition(&store, source, "src", "running").unwrap();
    let base_commit = workspace::resolve_commit(&repo, "HEAD").unwrap();
    session::record_start_commit(&store, source, "src", plan.revision, &base_commit).unwrap();
    for next in ["review", "completed"] { session::transition(&store, source, "src", next).unwrap(); }
    (root, repo, store, source, worktree)
}
fn handoff_input() -> crate::handoff::Handoff {
    crate::handoff::Handoff { goal: "Continue the source work".into(), non_goals: vec!["No redesign".into()], files: vec![], constraints: vec!["Keep focused".into()], acceptance_commands: vec!["cargo test".into()], worktree_path: "ignored-client-path".into() }
}

// [ADR-0038.D5] The handoff source is the task's managed worktree, resolved on the backend, and only for finished tasks.
#[test]
fn handoff_source_resolves_to_the_task_worktree() {
    let (root, _repo, store, source, worktree) = handoff_fixture("resolve");
    let resolved = crate::handoff::dispatch::resolve_source(&store, source, "src").unwrap();
    assert_eq!(resolved.dir, worktree);
    let expected_tip = workspace::resolve_commit(&_repo, "bentobox/src").unwrap();
    assert_eq!(resolved.base_branch.as_deref(), Some(expected_tip.as_str()));
    drop(resolved);
    let (text, _) = crate::handoff::dispatch::render_for(&store, source, "src", handoff_input()).unwrap();
    assert!(text.contains(&format!("Worktree:\n{}", worktree.display())), "{text}");
    assert!(text.contains("- lib.txt"), "changed files come from the source branch: {text}");
    assert!(crate::handoff::dispatch::resolve_source(&store, source, "missing").is_err());
    session::transition(&store, source, "src", "completed").unwrap_err();
    std::fs::remove_dir_all(root).unwrap();
}

// [ADR-0038.D5] A source worktree with uncommitted changes is refused.
#[test]
fn handoff_refuses_uncommitted_source_changes() {
    let (root, _repo, store, source, worktree) = handoff_fixture("dirty");
    std::fs::write(worktree.join("draft.txt"), "uncommitted").unwrap();
    let error = crate::handoff::dispatch::resolve_source(&store, source, "src").err().unwrap();
    assert!(error.contains("commit source changes first"), "{error}");
    let error = crate::handoff::dispatch::render_for(&store, source, "src", handoff_input()).err().unwrap();
    assert!(error.contains("commit source changes first"), "{error}");
    std::fs::remove_dir_all(root).unwrap();
}

// [ADR-0038.D5] A dispatched task starts with the envelope as its prompt, in a worktree branched from the source task.
#[test]
fn dispatched_handoff_starts_with_its_prompt_and_base_branch() {
    tauri::async_runtime::block_on(async {
        let (root, repo, store, source, _worktree) = handoff_fixture("dispatch");
        let target = store.create_session("active").unwrap();
        store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.to_string_lossy().to_string(), target]).unwrap();
        let mut runner = Runner::with_emitter(store.clone(), Arc::new(|_, _| {}));
        runner.launch = Arc::new(|_| Some(launch("inspect")));
        let dispatched = crate::handoff::dispatch::dispatch(&store, &runner, source, "src", Some(target), "codex", None, handoff_input()).unwrap();
        assert_eq!(dispatched.session_id, target);
        let plan = current_plan(&store, target);
        let task = plan.tasks.iter().find(|task| task.id == dispatched.task_id).unwrap();
        let expected_tip = workspace::resolve_commit(&repo, "bentobox/src").unwrap();
        assert_eq!(task.base_branch.as_deref(), Some(expected_tip.as_str()), "handoff target must pin to source tip commit");
        assert!(task.prompt.as_deref().is_some_and(|prompt| prompt.starts_with("Goal:\nContinue the source work")));
        let events = wait_for(&store, target, "agent_message", 1).await;
        let received: serde_json::Value = serde_json::from_str(events.iter().find(|event| event.kind == "agent_message").unwrap().payload["text"].as_str().unwrap()).unwrap();
        assert_eq!(received["prompt"].as_str().and_then(|prompt| prompt.strip_prefix(&format!("{LANGUAGE_INSTRUCTION}\n\n"))), task.prompt.as_deref());
        let cwd = PathBuf::from(received["cwd"].as_str().unwrap());
        assert_eq!(std::fs::read_to_string(cwd.join("lib.txt")).unwrap(), "source work\n", "the receiving worktree starts from the source branch");
        // The dispatched task must have recorded start_commit matching the source tip
        let target_plan = current_plan(&store, target);
        let running_task = target_plan.tasks.iter().find(|t| t.id == dispatched.task_id).unwrap();
        assert_eq!(running_task.start_commit.as_deref(), Some(expected_tip.as_str()));
        runner.shutdown();
        std::fs::remove_dir_all(root).unwrap();
    });
}

// [ADR-0010.D1] Fetch is not a read tool for the orchestrator; its permission request is denied.
#[test]
fn orchestrator_fetch_permission_is_denied() {
    tauri::async_runtime::block_on(async {
        let (root, store, runner, session_id) = orchestrator_fixture("orch_fetch");
        runner.revise_plan(session_id, current_plan(&store, session_id).tasks, "split it".into(), 1).await.unwrap();
        let events = store.events(session_id, 0, 1000).unwrap();
        assert!(events.iter().any(|event| event.kind == "agent_log" && event.payload["text"].as_str().is_some_and(|text| text.contains("denied: Fetch"))));
        std::fs::remove_dir_all(root).unwrap();
    });
}

// [ADR-0010.D1] Leaving read-only mode mid-turn cancels the turn at once instead of waiting for it to end.
#[test]
fn orchestrator_leaving_read_only_mode_aborts_the_turn() {
    tauri::async_runtime::block_on(async {
        let (root, store, runner, session_id) = orchestrator_fixture("orch_mode_leave");
        let before = current_plan(&store, session_id);
        let error = tokio::time::timeout(Duration::from_secs(10), runner.revise_plan(session_id, before.tasks.clone(), "split it".into(), 1)).await.expect("turn was not aborted").unwrap_err();
        assert!(error.contains("left its read-only mode"), "{error}");
        assert_eq!(current_plan(&store, session_id), before);
        assert!(runner.registry.lock().unwrap().orchestrating.is_empty());
        std::fs::remove_dir_all(root).unwrap();
    });
}

// [ADR-0010.D1] The workspace snapshot never opens a FIFO or follows a symlink, so it cannot hang the call.
#[test]
fn orchestrator_snapshot_skips_fifos_and_symlinks() {
    tauri::async_runtime::block_on(async {
        let (root, store, runner, session_id) = orchestrator_fixture("orch_valid");
        assert!(std::process::Command::new("mkfifo").arg(root.join("pipe")).status().unwrap().success());
        std::os::unix::fs::symlink(root.join("pipe"), root.join("link")).unwrap();
        let plan = tokio::time::timeout(Duration::from_secs(10), runner.revise_plan(session_id, current_plan(&store, session_id).tasks, "split it".into(), 1)).await.expect("snapshot hung").unwrap();
        assert_eq!(plan.revision, 2);
        std::fs::remove_dir_all(root).unwrap();
    });
}

fn orch_reply(tasks: serde_json::Value) -> String { format!("```json\n{tasks}\n```") }

fn prior_task(id: &str, pinned: bool) -> PlanTask {
    let (_, _, _, _, mut task) = setup();
    task.id = id.into();
    task.harness = "claude".into();
    task.pinned = pinned;
    task
}

// [ADR-0011.D1] The orchestrator cannot assign a team, which would replace the allowed harness at run time.
#[test]
fn orchestrator_team_assignment_is_rejected_unless_kept() {
    let harnesses = vec!["codex".to_owned()];
    let reply = orch_reply(json!([{"id": "b", "title": "B", "harness": "codex", "team": "anything"}]));
    let error = orchestrator::parse_plan_reply(&reply, &[], &harnesses, false).unwrap_err();
    assert!(error.contains("only the user can assign teams"), "{error}");
    let mut kept = prior_task("b", false);
    kept.team = "anything".into();
    let tasks = orchestrator::parse_plan_reply(&reply, &[kept], &harnesses, false).unwrap();
    assert_eq!(tasks[0].team, "anything");
}

// [ADR-0028.D2] A revision may not drop a pinned task, and keeps a task's handoff prompt and base branch.
#[test]
fn orchestrator_revision_keeps_pinned_tasks_and_handoff_fields() {
    let harnesses = vec!["codex".to_owned()];
    let reply = orch_reply(json!([{"id": "b", "title": "B", "harness": "codex"}]));
    let error = orchestrator::parse_plan_reply(&reply, &[prior_task("a", true)], &harnesses, false).unwrap_err();
    assert!(error.contains("dropped pinned task a"), "{error}");
    let mut prior = prior_task("b", false);
    prior.prompt = Some("envelope".into());
    prior.base_branch = Some("bentobox/src".into());
    let tasks = orchestrator::parse_plan_reply(&reply, &[prior], &harnesses, false).unwrap();
    assert_eq!(tasks[0].prompt.as_deref(), Some("envelope"));
    assert_eq!(tasks[0].base_branch.as_deref(), Some("bentobox/src"));
}

// [ADR-0028.D2] Revising a plan never carries a client-supplied task baseline forward.
#[test]
fn orchestrator_revision_clears_previous_start_commit() {
    let harnesses = vec!["codex".to_owned()];
    let reply = orch_reply(json!([{"id": "b", "title": "B", "harness": "codex"}]));
    for pinned in [false, true] {
        let mut prior = prior_task("b", pinned);
        prior.start_commit = Some("untrusted".into());
        let tasks = orchestrator::parse_plan_reply(&reply, &[prior], &harnesses, false).unwrap();
        assert_eq!(tasks[0].start_commit, None);
    }
}

// [ADR-0028.D3] Task count, id length and the reserved orchestrator id are bounded.
#[test]
fn orchestrator_reply_limits_are_enforced() {
    let harnesses = vec!["codex".to_owned()];
    let many: Vec<_> = (0..51).map(|i| json!({"id": format!("t{i}"), "title": "T", "harness": "codex"})).collect();
    assert!(orchestrator::parse_plan_reply(&orch_reply(json!(many)), &[], &harnesses, false).unwrap_err().contains("at most 50"));
    let long = "a".repeat(65);
    assert!(orchestrator::parse_plan_reply(&orch_reply(json!([{"id": long, "title": "T", "harness": "codex"}])), &[], &harnesses, false).unwrap_err().contains("invalid task id"));
    assert!(orchestrator::parse_plan_reply(&orch_reply(json!([{"id": "orchestrator", "title": "T", "harness": "codex"}])), &[], &harnesses, false).unwrap_err().contains("invalid task id"));
}

// [ADR-0030.D2] Runtime attribution follows the canonical team and observed fallback lifecycle.
#[test]
fn adr0030_team_runtime_tracks_canonical_route_and_fallback_until_cancelled() {
    tauri::async_runtime::block_on(async {
        let (mut runner, session, control, stop, mut task) = setup();
        insert_team(&runner.store, "canonical", &[("missing", None), ("fake", Some("model"))]);
        runner.store.connection().unwrap().execute("UPDATE teams SET name = 'friendly' WHERE id = 'canonical'", []).unwrap();
        task.team = "friendly".into();
        runner.launch = Arc::new(|id| if id == "fake" { Some(launch("stop")) } else { None });
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.run_task(session, task, cwd, control, stop).await });
        wait_for(&runner.store, session, "permission_request", 1).await;
        let statuses = runner.running_team_status().unwrap().tasks;
        assert_eq!(statuses.len(), 1);
        assert_eq!(statuses[0].team_id, "canonical");
        assert_eq!(statuses[0].team_name, "friendly");
        assert_eq!(statuses[0].active.as_ref().unwrap().step_index, 1);
        assert_eq!(statuses[0].skipped[0].step_index, 0);
        assert_eq!(statuses[0].skipped[0].reason.as_deref(), Some("harness is not runnable"));
        let events = runner.store.events(session, 0, 1000).unwrap();
        let fallback = events.iter().find(|event| event.kind == "team_fallback").unwrap();
        assert_eq!(fallback.payload["team_id"], "canonical");
        assert_eq!(fallback.payload["from_index"], 0);
        assert_eq!(fallback.payload["to_index"], 1);
        runner.stop(session, "task").unwrap();
        handle.await.unwrap();
        assert!(runner.running_team_status().unwrap().tasks.is_empty());
    });
}

// [ADR-0030.D2] Registry attribution is independent per running task.
#[test]
fn adr0030_team_runtime_keeps_concurrent_tasks_independent() {
    let (runner, session, control, _, _) = setup();
    assert!(runner.running_team_status().unwrap().unattributed_tasks);
    let first = (session, "task".to_string());
    let second = (session, "other".to_string());
    let step = crate::teams::TeamStep { harness: "fake".into(), model: None, effort: None };
    {
        let mut registry = runner.registry.lock().unwrap();
        registry.running.insert(second.clone(), control);
        for key in [&first, &second] {
            registry.team_status.insert(key.clone(), RunningTeamStatus { session_id: session, task_id: key.1.clone(), team_id: "team".into(), team_name: "team".into(), active: None, skipped: Vec::new() });
        }
    }
    assert!(!runner.running_team_status().unwrap().unattributed_tasks);
    runner.team_status_update(&first, |status| status.active = Some(TeamStepStatus { step_index: 0, step: step.clone(), reason: None })).unwrap();
    runner.team_status_update(&second, |status| status.active = Some(TeamStepStatus { step_index: 1, step, reason: None })).unwrap();
    let statuses = runner.running_team_status().unwrap().tasks;
    assert_eq!(statuses.len(), 2);
    assert!(statuses.iter().any(|status| status.task_id == "task" && status.active.as_ref().unwrap().step_index == 0));
    assert!(statuses.iter().any(|status| status.task_id == "other" && status.active.as_ref().unwrap().step_index == 1));
    runner.registry.lock().unwrap().running.remove(&first);
    assert_eq!(runner.running_team_status().unwrap().tasks.len(), 1);
}

// [ADR-0030.D2] A start notice is emitted after registration without holding the registry lock.
#[test]
fn adr0030_team_runtime_start_notice_observes_registered_task() {
    tauri::async_runtime::block_on(async {
        let (mut runner, session, _, _, task) = setup();
        runner.registry.lock().unwrap().running.clear();
        runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session]).unwrap();
        runner.launch = Arc::new(|_| Some(launch("stop")));
        let registry = runner.registry.clone();
        let observed = Arc::new(AtomicBool::new(false));
        let seen = observed.clone();
        runner.emit = Arc::new(move |_, _| {
            if let Ok(registry) = registry.try_lock() {
                if registry.running.contains_key(&(session, "task".into())) { seen.store(true, Ordering::Relaxed); }
            }
        });
        session::propose(&runner.store, session, vec![task]).unwrap();
        session::approve(&runner.store, session, 1).unwrap();
        runner.start(session).unwrap();
        assert!(observed.load(Ordering::Relaxed));
        runner.shutdown();
    });
}

// [ADR-0030.D2] Concurrent real attempts on one team retain independent live attribution.
#[test]
fn adr0030_team_runtime_concurrent_live_attempts() {
    tauri::async_runtime::block_on(async {
        let (mut runner, session, first_control, first_stop, mut first) = setup();
        insert_team(&runner.store, "parallel", &[("fake", None)]);
        first.team = "parallel".into();
        let mut second = first.clone();
        second.id = "other".into();
        let (stop, second_stop) = watch::channel(false);
        let second_control = Arc::new(TaskControl {
            events: Arc::new(Mutex::new(EventWriter::new(runner.store.clone(), session, second.id.clone(), runner.emit.clone()))),
            pending: Mutex::new(HashMap::new()), active_session: Mutex::new(None),
            send_queue: Mutex::new(SendQueue { messages: VecDeque::new(), closed: false }),
            turn_started: Mutex::new(Some(std::time::Instant::now())),
            dequeue_hook: Mutex::new(None), prompt_notify: Arc::new(tokio::sync::Notify::new()),
            abort: Mutex::new(None), preserve_worktree: AtomicBool::new(false), keep_worktree: AtomicBool::new(false), revision: 1, stop,
        });
        runner.registry.lock().unwrap().running.insert((session, second.id.clone()), second_control.clone());
        runner.launch = Arc::new(|_| Some(launch("stop")));
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let a = runner.clone();
        let first_cwd = cwd.clone();
        let first_handle = tauri::async_runtime::spawn(async move { a.run_task(session, first, first_cwd, first_control, first_stop).await });
        let b = runner.clone();
        let second_handle = tauri::async_runtime::spawn(async move { b.run_task(session, second, cwd, second_control, second_stop).await });
        wait_for(&runner.store, session, "permission_request", 2).await;
        let snapshot = runner.running_team_status().unwrap();
        assert_eq!(snapshot.tasks.len(), 2);
        assert!(snapshot.tasks.iter().all(|status| status.team_id == "parallel" && status.active.as_ref().is_some_and(|active| active.step_index == 0)));
        runner.stop(session, "task").unwrap();
        first_handle.await.unwrap();
        let remaining = runner.running_team_status().unwrap().tasks;
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].task_id, "other");
        runner.stop(session, "other").unwrap();
        second_handle.await.unwrap();
        assert!(runner.running_team_status().unwrap().tasks.is_empty());
    });
}

// [ADR-0030.D2] Neither user changes nor agent-originated changes leave stale team attribution.
#[test]
fn adr0030_team_runtime_invalidates_changed_model() {
    tauri::async_runtime::block_on(async {
        for agent_change in [false, true] {
            let (runner, session, control, stop, task) = setup();
            let key = (session, task.id.clone());
            let status = RunningTeamStatus { session_id: session, task_id: task.id.clone(), team_id: "team".into(), team_name: "team".into(), active: Some(TeamStepStatus { step_index: 0, step: crate::teams::TeamStep { harness: "fake".into(), model: None, effort: None }, reason: None }), skipped: Vec::new() };
            if agent_change { runner.registry.lock().unwrap().team_status.insert(key.clone(), status.clone()); }
            let worker = runner.clone();
            let cwd = std::env::temp_dir().to_string_lossy().into_owned();
            let scenario = if agent_change { "model_removed_update" } else { "model_response_rewrite" };
            let handle = tauri::async_runtime::spawn(async move { worker.execute(session, &task, &cwd, control, stop, launch(scenario), Duration::from_secs(5)).await });
            wait_for(&runner.store, session, "agent_message", 1).await;
            if !agent_change {
                runner.registry.lock().unwrap().team_status.insert(key, status);
                runner.set_model(session, "task", "new").await.unwrap();
            }
            let snapshot = runner.running_team_status().unwrap();
            assert!(snapshot.tasks.is_empty());
            assert!(snapshot.unattributed_tasks);
            runner.stop(session, "task").unwrap();
            handle.await.unwrap().unwrap();
        }
    });
}

// [ADR-0030.D2] A live effort change invalidates the selected team-step snapshot.
#[test]
fn adr0030_team_runtime_invalidates_changed_effort() {
    tauri::async_runtime::block_on(async {
        let (runner, session, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.execute(session, &task, &cwd, control, stop, launch("effort_inspect"), Duration::from_secs(5)).await });
        wait_for(&runner.store, session, "agent_message", 1).await;
        runner.registry.lock().unwrap().team_status.insert((session, "task".into()), RunningTeamStatus {
            session_id: session, task_id: "task".into(), team_id: "team".into(), team_name: "team".into(),
            active: Some(TeamStepStatus { step_index: 0, step: crate::teams::TeamStep { harness: "fake".into(), model: None, effort: Some("minimal".into()) }, reason: None }), skipped: Vec::new(),
        });
        runner.set_effort(session, "task", Some("xhigh")).await.unwrap();
        let snapshot = runner.running_team_status().unwrap();
        assert!(snapshot.tasks.is_empty());
        assert!(snapshot.unattributed_tasks);
        runner.stop(session, "task").unwrap();
        handle.await.unwrap().unwrap();
    });
}

// [ADR-0030.D2] Orchestration uncertainty is published on both entry and early exit.
#[test]
fn adr0030_team_runtime_orchestration_notifies_on_early_failure() {
    tauri::async_runtime::block_on(async {
        let (mut runner, session, _, _, _) = setup();
        let registry = runner.registry.clone();
        let notices = Arc::new(Mutex::new(Vec::new()));
        let recorded = notices.clone();
        runner.emit = Arc::new(move |_, _| {
            if let Ok(registry) = registry.try_lock() { recorded.lock().unwrap().push(!registry.orchestrating.is_empty()); }
        });
        assert!(runner.orchestrate(session, "plan".into()).await.is_err());
        assert_eq!(*notices.lock().unwrap(), [true, false]);
        assert!(!runner.running_team_status().unwrap().orchestrating);
    });
}

// [ADR-0030.D2] An agent-originated mode change cannot leave stale team attribution.
#[test]
fn adr0030_team_runtime_invalidates_agent_mode_change() {
    tauri::async_runtime::block_on(async {
        let (runner, session, control, stop, task) = setup();
        runner.registry.lock().unwrap().team_status.insert((session, task.id.clone()), RunningTeamStatus {
            session_id: session, task_id: task.id.clone(), team_id: "team".into(), team_name: "team".into(),
            active: Some(TeamStepStatus { step_index: 0, step: crate::teams::TeamStep { harness: "fake".into(), model: None, effort: None }, reason: None }), skipped: Vec::new(),
        });
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.execute(session, &task, &cwd, control, stop, launch("native_mode_notification"), Duration::from_secs(5)).await });
        wait_for(&runner.store, session, "agent_message", 1).await;
        let snapshot = runner.running_team_status().unwrap();
        assert!(snapshot.tasks.is_empty());
        assert!(snapshot.unattributed_tasks);
        runner.stop(session, "task").unwrap();
        handle.await.unwrap().unwrap();
    });
}

// [ADR-0030.D2] An unsolicited effort catalog removal invalidates live attribution.
#[test]
fn adr0030_team_runtime_invalidates_agent_effort_update() {
    tauri::async_runtime::block_on(async {
        let (runner, session, control, stop, task) = setup();
        runner.registry.lock().unwrap().team_status.insert((session, task.id.clone()), RunningTeamStatus {
            session_id: session, task_id: task.id.clone(), team_id: "team".into(), team_name: "team".into(),
            active: Some(TeamStepStatus { step_index: 0, step: crate::teams::TeamStep { harness: "fake".into(), model: None, effort: Some("minimal".into()) }, reason: None }), skipped: Vec::new(),
        });
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.execute(session, &task, &cwd, control, stop, launch("effort_removed_update"), Duration::from_secs(5)).await });
        wait_for(&runner.store, session, "agent_message", 1).await;
        let snapshot = runner.running_team_status().unwrap();
        assert!(snapshot.tasks.is_empty());
        assert!(snapshot.unattributed_tasks);
        runner.stop(session, "task").unwrap();
        handle.await.unwrap().unwrap();
    });
}

// [ADR-0030.D2] A catalog refresh that preserves the selected values does not erase live attribution.
#[test]
fn adr0030_team_runtime_preserves_unchanged_agent_config() {
    tauri::async_runtime::block_on(async {
        let (runner, session, control, stop, task) = setup();
        runner.registry.lock().unwrap().team_status.insert((session, task.id.clone()), RunningTeamStatus {
            session_id: session, task_id: task.id.clone(), team_id: "team".into(), team_name: "team".into(),
            active: Some(TeamStepStatus { step_index: 0, step: crate::teams::TeamStep { harness: "fake".into(), model: Some("old".into()), effort: None }, reason: None }), skipped: Vec::new(),
        });
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.execute(session, &task, &cwd, control, stop, launch("model_same_update"), Duration::from_secs(5)).await });
        wait_for(&runner.store, session, "agent_message", 1).await;
        let snapshot = runner.running_team_status().unwrap();
        assert_eq!(snapshot.tasks.len(), 1);
        assert!(snapshot.tasks[0].active.is_some());
        assert!(!snapshot.unattributed_tasks);
        runner.stop(session, "task").unwrap();
        handle.await.unwrap().unwrap();
    });
}

// [ADR-0030.D2] A config-based mode change invalidates live team attribution.
#[test]
fn adr0030_team_runtime_invalidates_agent_config_mode_change() {
    tauri::async_runtime::block_on(async {
        let (runner, session, control, stop, task) = setup();
        runner.registry.lock().unwrap().team_status.insert((session, task.id.clone()), RunningTeamStatus {
            session_id: session, task_id: task.id.clone(), team_id: "team".into(), team_name: "team".into(),
            active: Some(TeamStepStatus { step_index: 0, step: crate::teams::TeamStep { harness: "fake".into(), model: None, effort: None }, reason: None }), skipped: Vec::new(),
        });
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.execute(session, &task, &cwd, control, stop, launch("config_modes_update"), Duration::from_secs(5)).await });
        wait_for(&runner.store, session, "agent_message", 1).await;
        let snapshot = runner.running_team_status().unwrap();
        assert!(snapshot.tasks.is_empty());
        assert!(snapshot.unattributed_tasks);
        runner.stop(session, "task").unwrap();
        handle.await.unwrap().unwrap();
    });
}

// [ADR-0030.D2] Rejected mode, model and effort requests preserve observed team attribution.
#[test]
fn adr0030_team_runtime_preserves_attribution_after_rejected_changes() {
    tauri::async_runtime::block_on(async {
        let (runner, session, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.execute(session, &task, &cwd, control, stop, launch("reject_runtime_config"), Duration::from_secs(5)).await });
        wait_for(&runner.store, session, "agent_message", 1).await;
        runner.registry.lock().unwrap().team_status.insert((session, "task".into()), RunningTeamStatus {
            session_id: session, task_id: "task".into(), team_id: "team".into(), team_name: "team".into(),
            active: Some(TeamStepStatus { step_index: 0, step: crate::teams::TeamStep { harness: "fake".into(), model: Some("old".into()), effort: Some("minimal".into()) }, reason: None }), skipped: Vec::new(),
        });
        assert!(runner.set_mode(session, "task", "other").await.is_err());
        assert!(runner.set_model(session, "task", "new").await.is_err());
        assert!(runner.set_effort(session, "task", Some("not-advertised")).await.is_err());
        assert!(runner.set_effort(session, "task", Some("xhigh")).await.is_err());
        let snapshot = runner.running_team_status().unwrap();
        assert_eq!(snapshot.tasks.len(), 1);
        assert!(snapshot.tasks[0].active.is_some());
        assert!(!snapshot.unattributed_tasks);
        assert!(!runner.store.events(session, 0, 1000).unwrap().iter().any(|event| event.kind == "team_runtime_changed"));
        runner.stop(session, "task").unwrap();
        handle.await.unwrap().unwrap();
    });
}

// [ADR-0030.D2] A successful user mode change clears team attribution.
#[test]
fn adr0030_team_runtime_invalidates_successful_mode_change() {
    tauri::async_runtime::block_on(async {
        let (runner, session, control, stop, task) = setup();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.execute(session, &task, &cwd, control, stop, launch("config_modes_update"), Duration::from_secs(5)).await });
        wait_for(&runner.store, session, "agent_message", 1).await;
        runner.registry.lock().unwrap().team_status.insert((session, "task".into()), RunningTeamStatus {
            session_id: session, task_id: "task".into(), team_id: "team".into(), team_name: "team".into(),
            active: Some(TeamStepStatus { step_index: 0, step: crate::teams::TeamStep { harness: "fake".into(), model: None, effort: None }, reason: None }), skipped: Vec::new(),
        });
        runner.set_mode(session, "task", "code").await.unwrap();
        let snapshot = runner.running_team_status().unwrap();
        assert!(snapshot.tasks.is_empty());
        assert!(snapshot.unattributed_tasks);
        runner.stop(session, "task").unwrap();
        handle.await.unwrap().unwrap();
    });
}

fn sub_control(runner: &Runner, session: i64, id: &str) -> Arc<TaskControl> {
    let (stop, _) = watch::channel(false);
    let control = Arc::new(TaskControl {
        events: Arc::new(Mutex::new(EventWriter::new(runner.store.clone(), session, id.into(), runner.emit.clone()))),
        pending: Mutex::new(HashMap::new()),
        active_session: Mutex::new(None),
        send_queue: Mutex::new(SendQueue { messages: VecDeque::new(), closed: false }),
        turn_started: Mutex::new(Some(std::time::Instant::now())),
        dequeue_hook: Mutex::new(None),
        prompt_notify: Arc::new(tokio::sync::Notify::new()),
        abort: Mutex::new(None),
        preserve_worktree: AtomicBool::new(false),
        keep_worktree: AtomicBool::new(false),
        revision: 1,
        stop,
    });
    runner.registry.lock().unwrap().running.insert((session, id.into()), control.clone());
    control
}

fn orchestrated(main_status: &str, subs: &[&str]) -> (Runner, i64, Arc<TaskControl>, Vec<(PlanTask, Arc<TaskControl>)>) {
    let (runner, session, main_control, _stop, main) = setup();
    session::propose(&runner.store, session, vec![main.clone()]).unwrap();
    session::approve(&runner.store, session, 1).unwrap();
    session::transition(&runner.store, session, "task", "running").unwrap();
    let mut spawned = Vec::new();
    for id in subs {
        let mut sub = main.clone();
        sub.id = (*id).into();
        sub.title = format!("Inspect {id}");
        sub.harness = "codex".into();
        sub.model = Some("gpt".into());
        session::spawn_subagent(&runner.store, session, sub.clone()).unwrap();
        session::transition(&runner.store, session, id, "running").unwrap();
        let control = sub_control(&runner, session, id);
        control.events.lock().unwrap().append("user_message", json!({"text": "go"})).unwrap();
        control.events.lock().unwrap().append("agent_message", json!({"text": format!("found {id} ")})).unwrap();
        control.events.lock().unwrap().append("agent_message", json!({"text": "done"})).unwrap();
        spawned.push((sub, control));
    }
    if main_status == "review" { session::transition(&runner.store, session, "task", "review").unwrap(); }
    (runner, session, main_control, spawned)
}

#[test]
fn subagent_handback_is_synthetic_when_queued_and_delivered() { // [ADR-0044.D1]
    tauri::async_runtime::block_on(async {
        let (runner, session, main, subs) = orchestrated("running", &["sub-1"]);
        let task = runner.plan(session).unwrap().unwrap().tasks.into_iter().find(|task| task.id == "task").unwrap();
        let stop = main.stop.subscribe();
        let worker = runner.clone();
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let handle = tauri::async_runtime::spawn(async move { worker.execute(session, &task, &cwd, main, stop, launch("steer"), Duration::from_secs(5)).await });
        let events = wait_for(&runner.store, session, "permission_request", 1).await;
        let user_messages = events.iter().filter(|event| event.kind == "user_message").count();
        let id = events.iter().find(|event| event.kind == "permission_request").unwrap().payload["request_id"].as_str().unwrap();
        runner.report_subagent_result(session, &subs[0].0, &subs[0].1, "review", None).unwrap();
        let events = runner.store.events(session, 0, 1000).unwrap();
        let queued = events.iter().find(|event| event.kind == "queued_message" && event.payload["plan_task_id"] == "task").unwrap();
        assert_eq!(queued.payload["synthetic"], true);
        let message_id = queued.payload["message_id"].as_str().unwrap().to_owned();
        runner.respond(session, "task", id, "allow").unwrap();
        let events = wait_for(&runner.store, session, "user_message", user_messages + 1).await;
        let delivered = events.iter().find(|event| event.kind == "user_message" && event.payload["message_id"] == message_id).unwrap();
        assert_eq!(delivered.payload["plan_task_id"], "task");
        assert_eq!(delivered.payload["synthetic"], true);
        runner.stop(session, "task").unwrap();
        handle.await.unwrap().unwrap();
    });
}

#[test]
fn subagent_result_is_recorded_once_per_turn_and_queued_behind_running_main() { // [ADR-0012.D7]
    let (runner, session, main, subs) = orchestrated("running", &["sub-1"]);
    let (sub, control) = &subs[0];
    runner.report_subagent_result(session, sub, control, "review", None).unwrap();
    runner.report_subagent_result(session, sub, control, "review", None).unwrap();
    let events = runner.store.events(session, 0, 1000).unwrap();
    let results: Vec<_> = events.iter().filter(|e| e.kind == "subagent_result").collect();
    assert_eq!(results.len(), 1);
    let payload = &results[0].payload;
    assert_eq!(payload["plan_task_id"], "sub-1");
    assert_eq!(payload["label"], "Inspect sub-1");
    assert_eq!(payload["harness"], "codex");
    assert_eq!(payload["model"], "gpt");
    assert_eq!(payload["outcome"], "review");
    assert_eq!(payload["reply"], "found sub-1 done");
    assert!(payload["error"].is_null());
    assert!(payload["duration_secs"].is_number());
    let queue = main.send_queue.lock().unwrap();
    assert_eq!(queue.messages.len(), 1);
    let text = &queue.messages[0].text;
    assert!(text.starts_with("Sub-agent Inspect sub-1 (codex/gpt) finished: review in "));
    assert!(text.contains("found sub-1 done"));
    assert!(text.ends_with(SUBAGENT_INSTRUCTION));
    drop(queue);
    // A follow-up turn on the same sub-agent produces a new result.
    *control.turn_started.lock().unwrap() = Some(std::time::Instant::now());
    control.events.lock().unwrap().append("user_message", json!({"text": "again"})).unwrap();
    control.events.lock().unwrap().append("agent_message", json!({"text": "second"})).unwrap();
    runner.report_subagent_result(session, sub, control, "review", None).unwrap();
    let events = runner.store.events(session, 0, 1000).unwrap();
    assert_eq!(events.iter().filter(|e| e.kind == "subagent_result").last().unwrap().payload["reply"], "second");
}

#[test]
fn subagent_result_starts_a_turn_when_main_is_idle() { // [ADR-0012.D7]
    let (runner, session, main, subs) = orchestrated("review", &["sub-1"]);
    let (sub, control) = &subs[0];
    runner.report_subagent_result(session, sub, control, "failed", Some("max_tokens")).unwrap();
    assert_eq!(runner.plan(session).unwrap().unwrap().tasks[0].status, "running");
    let queue = main.send_queue.lock().unwrap();
    assert_eq!(queue.messages.len(), 1);
    assert!(queue.messages[0].text.contains("finished: failed in"));
    let events = runner.store.events(session, 0, 1000).unwrap();
    let queued = events.iter().find(|event| event.kind == "queued_message" && event.payload["plan_task_id"] == "task").unwrap();
    assert_eq!(queued.payload["synthetic"], true); // [ADR-0044.D1]
    assert_eq!(events.iter().find(|e| e.kind == "subagent_result").unwrap().payload["error"], "max_tokens");
}

#[test]
fn subagent_results_coalesce_in_finish_order_without_touching_user_messages() { // [ADR-0012.D7]
    let (runner, session, main, subs) = orchestrated("running", &["sub-1", "sub-2"]);
    runner.send(session, "task", "user question".into()).unwrap();
    runner.report_subagent_result(session, &subs[1].0, &subs[1].1, "review", None).unwrap();
    runner.report_subagent_result(session, &subs[0].0, &subs[0].1, "review", None).unwrap();
    let queue = main.send_queue.lock().unwrap();
    assert_eq!(queue.messages.len(), 2);
    assert_eq!(queue.messages[0].text, "user question");
    let merged = &queue.messages[1].text;
    assert!(merged.find("Inspect sub-2").unwrap() < merged.find("Inspect sub-1").unwrap());
    assert_eq!(merged.matches(SUBAGENT_INSTRUCTION).count(), 1);
    assert!(merged.ends_with(SUBAGENT_INSTRUCTION));
}

#[test]
fn subagent_result_is_only_recorded_when_main_is_terminal() { // [ADR-0012.D7]
    let (runner, session, main, subs) = orchestrated("running", &["sub-1"]);
    session::transition(&runner.store, session, "task", "failed").unwrap();
    runner.report_subagent_result(session, &subs[0].0, &subs[0].1, "review", None).unwrap();
    assert!(main.send_queue.lock().unwrap().messages.is_empty());
    assert_eq!(runner.store.events(session, 0, 1000).unwrap().iter().filter(|e| e.kind == "subagent_result").count(), 1);
}

#[test]
fn main_task_never_reports_a_subagent_result() { // [ADR-0012.D7]
    let (runner, session, main, _subs) = orchestrated("running", &[]);
    let plan = runner.plan(session).unwrap().unwrap();
    runner.report_subagent_result(session, &plan.tasks[0], &main, "review", None).unwrap();
    assert!(runner.store.events(session, 0, 1000).unwrap().iter().all(|e| e.kind != "subagent_result"));
}

/// Runs `task` to its first `review` in a session whose earlier primary run said `history`, returning the
/// session's events and the generated title, if any.
fn run_with_history(task: PlanTask, history: &[(&str, &str)]) -> (Vec<crate::db::Event>, Option<String>) {
    tauri::async_runtime::block_on(async {
        let captured = Arc::new(Mutex::new(None));
        let cap = captured.clone();
        let store = Store::open(":memory:").unwrap();
        let session_id = store.create_session("active").unwrap();
        store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id]).unwrap();
        for (kind, text) in history { store.append_event(session_id, None, kind, json!({"plan_task_id": "earlier", "text": text})).unwrap(); }
        let mut runner = Runner::with_emitters(store.clone(), Arc::new(|_, _| {}), Arc::new(move |_, title| { *cap.lock().unwrap() = Some(title.to_string()); }));
        runner.launch = Arc::new(|_| Some(launch("models")));
        let id = task.id.clone();
        session::propose(&runner.store, session_id, vec![task]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        runner.start(session_id).unwrap();
        tokio::time::timeout(Duration::from_secs(10), async { loop {
            let done = runner.store.events(session_id, 0, 1000).unwrap().iter().any(|e| e.kind == "task_state" && e.payload["status"] == "review" && e.payload["plan_task_id"] == id.as_str());
            if done { break; }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }}).await.unwrap();
        tokio::time::sleep(Duration::from_millis(300)).await;
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        runner.shutdown();
        let title = captured.lock().unwrap().clone();
        (events, title)
    })
}

fn history_task(id: &str, prompt: Option<&str>) -> PlanTask {
    PlanTask { id: id.into(), title: "next question".into(), team: "".into(), pinned: false, prompt: prompt.map(str::to_owned), base_branch: None, start_commit: None, harness: "claude-code".into(), model: None, effort: None, worktree: false, files: vec![], dependencies: vec![], estimated_tokens: None, status: "queued".into() }
}

fn first_prompt(events: &[crate::db::Event], task: &str) -> String {
    let reply = events.iter().find(|e| e.kind == "agent_message" && e.payload["plan_task_id"] == task).expect("agent reply");
    let echoed: serde_json::Value = serde_json::from_str(reply.payload["text"].as_str().unwrap()).unwrap();
    let prompt = echoed["prompt"].as_str().unwrap();
    // [ADR-0020.D3] every prompt starts with the language line; tests about what follows it ignore the line.
    prompt.strip_prefix(&format!("{LANGUAGE_INSTRUCTION}\n\n")).unwrap_or(prompt).to_owned()
}

#[test]
fn fresh_primary_run_is_seeded_with_the_session_transcript() {
    // [ADR-0049.D1] a new primary run in a session with an earlier conversation starts from that conversation, not from nothing
    let (events, _) = run_with_history(history_task("task-2", None), &[("user_message", "what is bentobox?"), ("agent_message", "a desktop agent runner")]);
    let prompt = first_prompt(&events, "task-2");
    assert!(prompt.contains("User: what is bentobox?\nAgent: a desktop agent runner"), "{prompt}");
    assert!(prompt.ends_with("New message:\nnext question"), "{prompt}");
    let shown = events.iter().find(|e| e.kind == "user_message" && e.payload["plan_task_id"] == "task-2").unwrap();
    assert_eq!(shown.payload["text"], "next question");
}

#[test]
fn fresh_session_run_keeps_the_bare_prompt() {
    // [ADR-0049.D1] a session with no earlier conversation sends the message as is
    let (events, _) = run_with_history(history_task("task-1", None), &[]);
    assert_eq!(first_prompt(&events, "task-1"), "next question");
}

#[test]
fn title_is_generated_only_for_the_first_message_of_a_session() {
    // [ADR-0018.D5] the first message names the session; a later run in the same session never renames it
    let (_, first) = run_with_history(history_task("task-1", None), &[]);
    assert!(first.is_some());
    let (_, later) = run_with_history(history_task("task-2", None), &[("user_message", "earlier"), ("agent_message", "reply")]);
    assert_eq!(later, None);
}

#[test]
fn sub_agent_never_renames_the_session() {
    // [ADR-0018.D5] a sub-agent's request is not the session's first message
    let (_, title) = run_with_history(history_task("sub-1", Some("check the tests")), &[]);
    assert_eq!(title, None);
}

#[test]
fn sub_agent_starts_from_a_brief_and_records_it() {
    // [ADR-0049.D2] a sub-agent receives a generated brief ending with its request, never the transcript as its prompt, and its handoff shows that brief
    let (events, _) = run_with_history(history_task("sub-1", Some("check the tests")), &[("user_message", "we use bun"), ("agent_message", "noted")]);
    let prompt = first_prompt(&events, "sub-1");
    assert!(prompt.ends_with("## Original request\ncheck the tests"), "{prompt}");
    assert!(!prompt.starts_with("This message continues an earlier conversation"), "{prompt}");
    assert!(prompt.chars().count() <= session::transcript::BRIEF_LIMIT);
    let handoff = events.iter().find(|e| e.kind == "handoff" && e.payload["plan_task_id"] == "sub-1").expect("handoff");
    assert_eq!(handoff.payload["handoff"]["brief"], prompt.as_str());
    assert_eq!(handoff.payload["handoff"]["brief_fallback"], false);
    // The side session's reply feeds the brief only; the log holds just the sub-agent's own turn.
    assert_eq!(events.iter().filter(|e| e.kind == "agent_message" && e.payload["plan_task_id"] == "sub-1").count(), 1);
}

#[test]
fn stopping_a_queued_task_cancels_it() {
    // [ADR-0056.D1] A task stuck in queued has no process, so Stop cancels it instead of failing.
    tauri::async_runtime::block_on(async {
        let (runner, session_id, _, _, template) = setup();
        runner.registry.lock().unwrap().running.clear();
        let mut task = template.clone();
        task.id = "t-queued".into();
        session::propose(&runner.store, session_id, vec![task]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        let plan = runner.plan(session_id).unwrap().unwrap();
        assert_eq!(plan.tasks[0].status, "queued");
        runner.stop(session_id, "t-queued").unwrap();
        assert_eq!(runner.plan(session_id).unwrap().unwrap().tasks[0].status, "cancelled");
    });
}

// [ADR-0012.D9] The main agent starts sub-agents through the orchestration tools, only on targets the user named.
#[test]
fn orchestration_tools_spawn_only_named_targets_and_report_status() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, _, _, template) = setup();
        runner.registry.lock().unwrap().running.clear();
        let mut main = template.clone();
        main.id = "main".into();
        session::propose(&runner.store, session_id, vec![main]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        let orchestration = runner.orchestration.clone();
        let call = |name: &str, arguments: serde_json::Value| {
            let runner = runner.clone();
            let orchestration = orchestration.clone();
            let message = serde_json::json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments}});
            async move { orchestration.handle(&runner, session_id, &message).await.unwrap()["result"].clone() }
        };
        let init = orchestration.handle(&runner, session_id, &serde_json::json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}})).await.unwrap();
        assert_eq!(init["result"]["serverInfo"]["name"], "bentobox");
        assert!(orchestration.handle(&runner, session_id, &serde_json::json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).await.is_none());

        let refused = call("spawn_subagent", serde_json::json!({"target": "fake/m", "request": "check it"})).await;
        assert_eq!(refused["isError"], true, "a target the user did not name is refused");

        orchestration.allow_targets(session_id, &["fake/m:high".to_string()], None).unwrap();
        let spawned = call("spawn_subagent", serde_json::json!({"target": "fake/m:high", "request": "check it"})).await;
        assert_eq!(spawned["isError"], false, "{spawned}");
        let id = serde_json::from_str::<serde_json::Value>(spawned["content"][0]["text"].as_str().unwrap()).unwrap()["id"].as_str().unwrap().to_owned();
        let task = runner.plan(session_id).unwrap().unwrap().tasks.into_iter().find(|task| task.id == id).unwrap();
        assert!(session::is_sub_agent(&task));
        assert_eq!((task.harness.as_str(), task.model.as_deref(), task.effort.as_deref(), task.pinned), ("fake", Some("m"), Some("high"), true));

        let listed = call("list_subagents", serde_json::json!({})).await;
        assert!(listed["content"][0]["text"].as_str().unwrap().contains(&id));
        let status = call("subagent_status", serde_json::json!({"id": id})).await;
        assert_eq!(status["isError"], false);
        let unknown = call("stop_subagent", serde_json::json!({"id": "main"})).await;
        assert_eq!(unknown["isError"], true, "only sub-agents of the session can be controlled");
        runner.shutdown();
    });
}

// [ADR-0012.D9] The orchestration server answers MCP over HTTP on localhost, and only for a valid session token.
#[test]
fn orchestration_server_speaks_mcp_over_http_with_a_session_token() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    tauri::async_runtime::block_on(async {
        let (runner, session_id, _, _, _) = setup();
        let url = runner.orchestration.url_for(&runner, session_id).await.unwrap();
        let (host, path) = url.strip_prefix("http://").unwrap().split_once('/').unwrap();
        let post = |path: String, body: String| {
            let host = host.to_owned();
            async move {
                let mut stream = tokio::net::TcpStream::connect(&host).await.unwrap();
                let request = format!("POST /{path} HTTP/1.1\r\nHost: {host}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len());
                stream.write_all(request.as_bytes()).await.unwrap();
                let mut response = String::new();
                stream.read_to_string(&mut response).await.unwrap();
                response
            }
        };
        let listed = post(path.to_owned(), r#"{"jsonrpc":"2.0","id":7,"method":"tools/list"}"#.into()).await;
        assert!(listed.starts_with("HTTP/1.1 200"), "{listed}");
        assert!(listed.contains("spawn_subagent") && listed.contains("stop_subagent"));
        let wrong = post("mcp/not-a-token".into(), r#"{"jsonrpc":"2.0","id":7,"method":"tools/list"}"#.into()).await;
        assert!(wrong.starts_with("HTTP/1.1 404"), "{wrong}");
    });
}

// [ADR-0089.D1] spawn_subagent uses an explicit short title when given, and derives a concise single-line fallback from the prompt otherwise.
#[test]
fn spawn_subagent_uses_explicit_title_or_concise_fallback() {
    tauri::async_runtime::block_on(async {
        let (runner, session_id, _, _, template) = setup();
        runner.registry.lock().unwrap().running.clear();
        let mut main = template.clone();
        main.id = "main".into();
        session::propose(&runner.store, session_id, vec![main]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        let orchestration = runner.orchestration.clone();
        orchestration.allow_targets(session_id, &["fake/m".to_string()], None).unwrap();
        let call = |arguments: serde_json::Value| {
            let runner = runner.clone();
            let orchestration = orchestration.clone();
            let message = serde_json::json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "spawn_subagent", "arguments": arguments}});
            async move { orchestration.handle(&runner, session_id, &message).await.unwrap()["result"].clone() }
        };

        let explicit = call(serde_json::json!({"target": "fake/m", "title": "  Implement PR #11 UI  ", "request": "Use design-studio to implement the full frontend UI."})).await;
        assert_eq!(explicit["isError"], false, "{explicit}");
        let explicit_id = serde_json::from_str::<serde_json::Value>(explicit["content"][0]["text"].as_str().unwrap()).unwrap()["id"].as_str().unwrap().to_owned();

        let long_request = "Use the `design-studio` and `frontend-skill` skills to implement the frontend UI for the newly accepted ADRs from PR #11\nExtra line";
        let fallback = call(serde_json::json!({"target": "fake/m", "request": long_request})).await;
        assert_eq!(fallback["isError"], false, "{fallback}");
        let fallback_id = serde_json::from_str::<serde_json::Value>(fallback["content"][0]["text"].as_str().unwrap()).unwrap()["id"].as_str().unwrap().to_owned();

        let tasks = runner.plan(session_id).unwrap().unwrap().tasks;
        let explicit_task = tasks.iter().find(|task| task.id == explicit_id).unwrap();
        assert_eq!(explicit_task.title, "Implement PR #11 UI");
        assert_eq!(explicit_task.prompt.as_deref(), Some("Use design-studio to implement the full frontend UI."));

        let fallback_task = tasks.iter().find(|task| task.id == fallback_id).unwrap();
        assert_eq!(fallback_task.prompt.as_deref(), Some(long_request));
        assert!(fallback_task.title.ends_with('…'));
        assert!(fallback_task.title.chars().count() <= 60);
        assert!(!fallback_task.title.contains('\n'));
        runner.shutdown();
    });
}

// [ADR-0012.D9] [ADR-0085.D5] Starting a sub-agent gives it its own MCP token and must not strip orchestration tools from the main agent.
#[test]
fn subagent_mcp_token_does_not_disable_main_agent_orchestration_tools() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    tauri::async_runtime::block_on(async {
        let (runner, session_id, _, _, template) = setup();
        runner.registry.lock().unwrap().running.clear();
        let mut main = template.clone();
        main.id = "main".into();
        session::propose(&runner.store, session_id, vec![main]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        runner.orchestration.allow_targets(session_id, &["fake/m".to_string()], None).unwrap();

        let main_url = runner.orchestration.url_for_agent(&runner, session_id, false, None).await.unwrap();
        let sub_url = runner.orchestration.url_for_agent(&runner, session_id, true, None).await.unwrap();
        assert_ne!(main_url, sub_url);

        let post = |url: String, body: String| async move {
            let (host, path) = url.strip_prefix("http://").unwrap().split_once('/').unwrap();
            let mut stream = tokio::net::TcpStream::connect(host).await.unwrap();
            let request = format!("POST /{path} HTTP/1.1\r\nHost: {host}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len());
            stream.write_all(request.as_bytes()).await.unwrap();
            let mut response = String::new();
            stream.read_to_string(&mut response).await.unwrap();
            response
        };

        let sub_list = post(sub_url.clone(), r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#.into()).await;
        assert!(!sub_list.contains("spawn_subagent"), "{sub_list}");
        assert!(sub_list.contains("list_skills"), "{sub_list}");

        let sub_spawn = post(sub_url, r#"{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"spawn_subagent","arguments":{"target":"fake/m","request":"nope"}}}"#.into()).await;
        assert!(sub_spawn.contains("unknown tool: spawn_subagent"), "{sub_spawn}");

        let main_list = post(main_url.clone(), r#"{"jsonrpc":"2.0","id":3,"method":"tools/list"}"#.into()).await;
        assert!(main_list.contains("spawn_subagent"), "{main_list}");

        let main_spawn = post(main_url, r#"{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"spawn_subagent","arguments":{"target":"fake/m","request":"audit it"}}}"#.into()).await;
        assert!(main_spawn.contains(r#""isError":false"#), "{main_spawn}");
        runner.shutdown();
    });
}

fn command_prompts(first: &str, follow_ups: &[&str], history: &[(&str, &str)]) -> (Vec<String>, Vec<crate::db::Event>) {
    tauri::async_runtime::block_on(async {
        let (mut runner, session_id, _, _, mut task) = setup();
        runner.registry.lock().unwrap().running.clear();
        runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![std::env::temp_dir().to_string_lossy().to_string(), session_id]).unwrap();
        for (kind, text) in history {
            runner.store.append_event(session_id, None, kind, json!({"plan_task_id": "earlier", "text": text})).unwrap();
        }
        runner.launch = Arc::new(|_| Some(launch("commands_inspect")));
        task.title = first.into();
        session::propose(&runner.store, session_id, vec![task]).unwrap();
        session::approve(&runner.store, session_id, 1).unwrap();
        runner.start(session_id).unwrap();
        let mut prompts = Vec::new();
        for turn in 0..=follow_ups.len() {
            if turn > 0 { runner.send(session_id, "task", follow_ups[turn - 1].into()).unwrap(); }
            tokio::time::timeout(Duration::from_secs(10), async { loop {
                let replies = runner.store.events(session_id, 0, 1000).unwrap().into_iter().filter(|e| e.kind == "agent_message" && e.payload["plan_task_id"] == "task").count();
                if replies > turn && runner.plan(session_id).unwrap().unwrap().tasks[0].status == "review" { break; }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }}).await.unwrap();
        }
        let events = runner.store.events(session_id, 0, 1000).unwrap();
        for event in events.iter().filter(|e| e.kind == "agent_message" && e.payload["plan_task_id"] == "task") {
            let parsed: serde_json::Value = serde_json::from_str(event.payload["text"].as_str().unwrap()).unwrap();
            prompts.push(parsed["prompt"].as_str().unwrap().to_owned());
        }
        runner.shutdown();
        (prompts, events)
    })
}

#[test]
fn adr0020_advertised_command_is_sent_unchanged() {
    // [ADR-0020.D4] [CHAT-13.S1] first turn and follow-up reach the agent byte for byte
    let (prompts, events) = command_prompts("/goal ship it", &["/goal clear"], &[]);
    assert_eq!(prompts, ["/goal ship it", "/goal clear"]);
    assert!(events.iter().all(|e| e.kind != "command_not_run"));
}

#[test]
fn adr0020_unadvertised_command_is_ordinary_text_with_a_notice() {
    // [ADR-0020.D4] [CHAT-13.S2] a path is ordinary text without a notice
    let (prompts, events) = command_prompts("/nope now", &["/Users/x/file"], &[]);
    assert_eq!(prompts, [format!("{LANGUAGE_INSTRUCTION}\n\n/nope now"), format!("{LANGUAGE_INSTRUCTION}\n\n/Users/x/file")]);
    let notices: Vec<_> = events.iter().filter(|e| e.kind == "command_not_run").map(|e| e.payload["name"].clone()).collect();
    assert_eq!(notices, [json!("nope")]);
}

#[test]
fn adr0020_history_follows_a_first_turn_command() {
    // [ADR-0020.D4] [CHAT-13.S3] the transcript goes with the next ordinary message
    let (prompts, _) = command_prompts("/goal ship it", &["and then?", "more"], &[("user_message", "we use bun"), ("agent_message", "noted")]);
    assert_eq!(prompts[0], "/goal ship it");
    assert!(prompts[1].contains("we use bun") && prompts[1].contains("and then?"), "{}", prompts[1]);
    assert!(!prompts[2].contains("we use bun"), "{}", prompts[2]);
}
