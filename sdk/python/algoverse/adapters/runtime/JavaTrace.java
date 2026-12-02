/**
 * Real JDI tracer for the Algoverse Java IR v1 adapter.
 * Launches the user program under the JDWP connector and emits JSONL IR events.
 * This is not a source-level fake.
 */
import com.sun.jdi.AbsentInformationException;
import com.sun.jdi.ArrayReference;
import com.sun.jdi.ArrayType;
import com.sun.jdi.Bootstrap;
import com.sun.jdi.ClassType;
import com.sun.jdi.IntegerValue;
import com.sun.jdi.LocalVariable;
import com.sun.jdi.Location;
import com.sun.jdi.Method;
import com.sun.jdi.ObjectReference;
import com.sun.jdi.PrimitiveValue;
import com.sun.jdi.ReferenceType;
import com.sun.jdi.StackFrame;
import com.sun.jdi.StringReference;
import com.sun.jdi.ThreadReference;
import com.sun.jdi.Value;
import com.sun.jdi.VirtualMachine;
import com.sun.jdi.connect.Connector;
import com.sun.jdi.connect.LaunchingConnector;
import com.sun.jdi.event.BreakpointEvent;
import com.sun.jdi.event.Event;
import com.sun.jdi.event.EventSet;
import com.sun.jdi.event.ExceptionEvent;
import com.sun.jdi.event.MethodEntryEvent;
import com.sun.jdi.event.MethodExitEvent;
import com.sun.jdi.event.StepEvent;
import com.sun.jdi.event.VMDeathEvent;
import com.sun.jdi.event.VMDisconnectEvent;
import com.sun.jdi.request.BreakpointRequest;
import com.sun.jdi.request.ClassPrepareRequest;
import com.sun.jdi.request.EventRequest;
import com.sun.jdi.request.EventRequestManager;
import com.sun.jdi.request.ExceptionRequest;
import com.sun.jdi.request.MethodEntryRequest;
import com.sun.jdi.request.MethodExitRequest;
import com.sun.jdi.request.StepRequest;

import java.io.BufferedOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

public class JavaTrace {
    private static final int MAX_STEPS = 20000;
    private static final int MAX_ITEMS = 32;
    private static final String[] JDK_PREFIXES = {
        "java.", "javax.", "jdk.", "sun.", "com.sun.", "org.ietf.", "org.w3c.", "org.xml."
    };

    private final Path outPath;
    private final Path sourcePath;
    private final String sourceName;
    private final String sourceText;
    private final String mainClass;
    private final String classPath;
    private final List<String> userArgs;
    private final Path stdinPath;
    private final List<String> events = new ArrayList<>();
    private final long t0 = System.nanoTime();
    private int seq = 0;
    private int nextFr = 1;
    private int nextOid = 1;
    private final Map<String, Integer> framesOpen = new LinkedHashMap<>();
    private final Map<Integer, Integer> lastLineAt = new HashMap<>();
    private final Map<String, Object> objects = new HashMap<>();
    private final Map<String, Object> pendingReturn = new HashMap<>();
    private boolean raised = false;
    private boolean handled = false;
    private int steps = 0;
    private String sourceNameLower;

    public JavaTrace(Path outPath, Path sourcePath, String mainClass, String classPath, List<String> userArgs, Path stdinPath)
            throws Exception {
        this.outPath = outPath;
        this.sourcePath = sourcePath.toAbsolutePath().normalize();
        this.sourceName = this.sourcePath.getFileName().toString();
        this.sourceNameLower = this.sourceName.toLowerCase();
        this.sourceText = Files.readString(this.sourcePath, StandardCharsets.UTF_8);
        this.mainClass = mainClass;
        this.classPath = classPath;
        this.userArgs = userArgs;
        this.stdinPath = stdinPath;
    }

    public static void main(String[] args) throws Exception {
        Path out = null;
        Path source = null;
        String mainClass = null;
        String cp = ".";
        Path stdin = null;
        List<String> rest = new ArrayList<>();
        for (int i = 0; i < args.length; i++) {
            if ("--out".equals(args[i]) && i + 1 < args.length) out = Path.of(args[++i]);
            else if ("--source".equals(args[i]) && i + 1 < args.length) source = Path.of(args[++i]);
            else if ("--main".equals(args[i]) && i + 1 < args.length) mainClass = args[++i];
            else if ("--cp".equals(args[i]) && i + 1 < args.length) cp = args[++i];
            else if ("--stdin".equals(args[i]) && i + 1 < args.length) stdin = Path.of(args[++i]);
            else if ("--".equals(args[i])) {
                for (int j = i + 1; j < args.length; j++) rest.add(args[j]);
                break;
            } else {
                rest.add(args[i]);
            }
        }
        if (out == null || source == null || mainClass == null) {
            System.err.println("usage: JavaTrace --out rec.avtrace --source File.java --main Main --cp dir [-- args]");
            System.exit(2);
        }
        JavaTrace tracer = new JavaTrace(out, source, mainClass, cp, rest, stdin);
        int rc = tracer.run();
        System.exit(rc);
    }

    private int run() throws Exception {
        addSession();
        LaunchingConnector conn = Bootstrap.virtualMachineManager().defaultConnector();
        Map<String, Connector.Argument> cargs = conn.defaultArguments();
        StringBuilder mainVal = new StringBuilder(mainClass);
        for (String a : userArgs) {
            mainVal.append(' ').append(quote(a));
        }
        cargs.get("main").setValue(mainVal.toString());
        String cpArg = classPath.contains(" ") ? "\"" + classPath + "\"" : classPath;
        cargs.get("options").setValue("-cp " + cpArg);
        cargs.get("suspend").setValue("true");
        VirtualMachine vm = conn.launch(cargs);
        Process proc = vm.process();
        if (stdinPath != null) {
            Thread inT = new Thread(() -> {
                try (InputStream in = Files.newInputStream(stdinPath)) {
                    OutputStream dest = proc.getOutputStream();
                    in.transferTo(dest);
                    dest.close();
                } catch (Exception ignored) {}
            }, "algoverse-java-stdin");
            inT.setDaemon(true);
            inT.start();
        }
        Thread outT = pump(proc.getInputStream(), System.out);
        Thread errT = pump(proc.getErrorStream(), System.err);
        int exit = 0;
        boolean complete = true;
        try {
            EventRequestManager erm = vm.eventRequestManager();
            ClassPrepareRequest cpr = erm.createClassPrepareRequest();
            cpr.setSuspendPolicy(EventRequest.SUSPEND_ALL);
            cpr.enable();
            vm.resume();
            boolean started = false;
            boolean disconnected = false;
            while (!disconnected) {
                EventSet set = vm.eventQueue().remove(15000);
                if (set == null) {
                    complete = false;
                    addGap("truncated", "timed out waiting for a JDI event");
                    break;
                }
                boolean resume = true;
                for (Event ev : set) {
                    if (ev instanceof VMDeathEvent || ev instanceof VMDisconnectEvent) {
                        disconnected = true;
                        resume = false;
                        continue;
                    }
                    if (ev instanceof com.sun.jdi.event.ClassPrepareEvent cpe) {
                        ReferenceType rt = cpe.referenceType();
                        if (rt.name().equals(mainClass) || rt.name().endsWith("." + mainClass)) {
                            installMainBreakpoint(erm, rt);
                        }
                        continue;
                    }
                    if (ev instanceof BreakpointEvent bp) {
                        if (!started) {
                            started = true;
                            cpr.disable();
                            setupRequests(erm, bp.thread());
                            onUserStop(bp.thread(), bp.location(), null);
                        }
                        continue;
                    }
                    if (ev instanceof ExceptionEvent ex) {
                        onException(ex);
                        continue;
                    }
                    if (ev instanceof MethodEntryEvent me) {
                        if (isUserLocation(me.location())) {
                            onUserStop(me.thread(), me.location(), null);
                        }
                        continue;
                    }
                    if (ev instanceof MethodExitEvent mx) {
                        if (isUserLocation(mx.location())) {
                            onMethodExit(mx);
                        }
                        continue;
                    }
                    if (ev instanceof StepEvent se) {
                        steps++;
                        if (steps > MAX_STEPS) {
                            complete = false;
                            addGap("truncated", "stopped after " + MAX_STEPS + " debugger steps");
                            // let the program finish without more stepping
                            for (StepRequest sr : new ArrayList<>(erm.stepRequests())) {
                                sr.disable();
                            }
                            continue;
                        }
                        if (isUserLocation(se.location())) {
                            onUserStop(se.thread(), se.location(), null);
                        }
                    }
                }
                if (resume && !disconnected) set.resume();
            }
        } catch (Exception ex) {
            addEvent("diag", "observed", mapOf(
                "level", "error",
                "code", "tracer_error",
                "message", String.valueOf(ex.getMessage() == null ? ex : ex.getMessage()),
                "component", "adapter",
                "data", mapOf("category", "runtime", "certainty", "confirmed")
            ));
        } finally {
            closeOpenFrames();
            addEvent("lane.end", "observed", mapOf("lane", 0));
            try {
                if (proc.isAlive()) {
                    proc.waitFor();
                }
                exit = proc.exitValue();
            } catch (Exception ignored) {
                try { exit = proc.exitValue(); } catch (Exception ignored2) { exit = 0; }
            }
            outT.join(2000);
            errT.join(2000);
            try { vm.dispose(); } catch (Exception ignored) {}
        }
        String outcome = (raised && !handled && exit != 0) ? "exception" : (exit != 0 ? "exit" : "return");
        Map<String, Object> end = new LinkedHashMap<>();
        end.put("outcome", outcome);
        end.put("complete", complete);
        end.put("events", events.size() + 1);
        end.put("dropped", 0);
        end.put("exit_code", exit);
        addEvent("session.end", "observed", end);
        Files.write(outPath, String.join("", events).getBytes(StandardCharsets.UTF_8));
        return exit;
    }

    private void installMainBreakpoint(EventRequestManager erm, ReferenceType rt) {
        for (Method m : rt.methodsByName("main")) {
            if (!m.isStatic()) continue;
            List<Location> locs;
            try { locs = m.allLineLocations(); } catch (AbsentInformationException e) { continue; }
            if (locs.isEmpty()) continue;
            BreakpointRequest br = erm.createBreakpointRequest(locs.get(0));
            br.setSuspendPolicy(EventRequest.SUSPEND_ALL);
            br.enable();
            return;
        }
    }

    private void setupRequests(EventRequestManager erm, ThreadReference thread) {
        ExceptionRequest er = erm.createExceptionRequest(null, true, true);
        er.setSuspendPolicy(EventRequest.SUSPEND_ALL);
        er.enable();
        MethodEntryRequest mer = erm.createMethodEntryRequest();
        mer.setSuspendPolicy(EventRequest.SUSPEND_EVENT_THREAD);
        mer.enable();
        MethodExitRequest mxr = erm.createMethodExitRequest();
        mxr.setSuspendPolicy(EventRequest.SUSPEND_EVENT_THREAD);
        mxr.enable();
        // Drop leftover step requests and install one line-into with JDK exclusions.
        for (StepRequest sr : new ArrayList<>(erm.stepRequests())) sr.disable();
        StepRequest sr = erm.createStepRequest(thread, StepRequest.STEP_LINE, StepRequest.STEP_INTO);
        for (String p : JDK_PREFIXES) sr.addClassExclusionFilter(p);
        sr.setSuspendPolicy(EventRequest.SUSPEND_EVENT_THREAD);
        sr.enable();
    }

    private void onException(ExceptionEvent ev) {
        String typeName = "Throwable";
        String msg = "exception";
        try {
            ObjectReference ex = ev.exception();
            if (ex != null) {
                typeName = ex.referenceType().name();
                int dot = typeName.lastIndexOf('.');
                if (dot >= 0) typeName = typeName.substring(dot + 1);
                try {
                    Value v = ex.getValue(ex.referenceType().fieldByName("detailMessage"));
                    if (v instanceof StringReference s) msg = s.value();
                } catch (Exception ignored) {}
            }
        } catch (Exception ignored) {}
        Location catchLoc = ev.catchLocation();
        int fr = currentFr(ev.thread());
        Map<String, Object> exc = new LinkedHashMap<>();
        exc.put("t", "obj");
        exc.put("type", mapOf("name", typeName, "kind", "exception"));
        exc.put("msg", msg);
        if (!raised) {
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("lane", 0);
            payload.put("fr", fr);
            payload.put("loc", locOf(ev.location()));
            payload.put("exc", exc);
            addEvent("exc.raise", "observed", payload);
            raised = true;
        }
        if (catchLoc != null && !handled) {
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("lane", 0);
            payload.put("fr", fr);
            payload.put("loc", locOf(catchLoc));
            addEvent("exc.handled", "observed", payload);
            handled = true;
        }
    }

    private void onMethodExit(MethodExitEvent ev) {
        String name = ev.method().name();
        if ("<init>".equals(name) || "<clinit>".equals(name)) return;
        if (isJdk(ev.method().declaringType().name())) return;
        Object rv = decodeValue(ev.returnValue());
        pendingReturn.put(name, rv);
        // Frame exit is emitted when the user stack shrinks in onUserStop.
    }

    private void onUserStop(ThreadReference thread, Location loc, Value unused) {
        List<String> stack = userStack(thread);
        syncFrames(thread, stack);
        if (stack.isEmpty()) return;
        String top = stack.get(0);
        Integer frObj = framesOpen.get(top);
        int fr = frObj == null ? 0 : frObj;
        Map<String, Object> locm = locOf(loc);
        Object lineObj = locm.get("l");
        int line = lineObj instanceof Integer i ? i : 0;
        if (line > 0 && !Integer.valueOf(line).equals(lastLineAt.get(fr))) {
            addEvent("line", "observed", mapOf("lane", 0, "fr", fr, "loc", locm));
            lastLineAt.put(fr, line);
        }
        snapshotLocals(thread, fr, locm);
    }

    private List<String> userStack(ThreadReference thread) {
        List<String> names = new ArrayList<>();
        try {
            for (StackFrame frame : thread.frames()) {
                Location loc = frame.location();
                if (loc == null || !isUserLocation(loc)) continue;
                Method m = loc.method();
                if (m == null) continue;
                String n = m.name();
                if ("<init>".equals(n) || "<clinit>".equals(n)) n = m.declaringType().name();
                names.add(n);
            }
        } catch (Exception ignored) {}
        return names;
    }

    private void syncFrames(ThreadReference thread, List<String> names) {
        List<String> open = new ArrayList<>(framesOpen.keySet());
        // stacks are top-first; compare from the root (end).
        List<String> prevRoot = reverse(open);
        List<String> newRoot = reverse(names);
        int common = 0;
        while (common < prevRoot.size() && common < newRoot.size() && prevRoot.get(common).equals(newRoot.get(common))) {
            common++;
        }
        for (int i = prevRoot.size() - 1; i >= common; i--) {
            String name = prevRoot.get(i);
            Integer fr = framesOpen.remove(name);
            if (fr == null) continue;
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("lane", 0);
            payload.put("fr", fr);
            payload.put("how", "return");
            if (pendingReturn.containsKey(name)) {
                payload.put("v", encValue(pendingReturn.remove(name)));
            }
            addEvent("frame.exit", "observed", payload);
        }
        for (int i = common; i < newRoot.size(); i++) {
            String name = newRoot.get(i);
            int fr = nextFr++;
            framesOpen.put(name, fr);
            List<Object> args = new ArrayList<>();
            try {
                if (!thread.frames().isEmpty()) {
                    StackFrame top = thread.frame(0);
                    if (top.location() != null && name.equals(top.location().method().name())) {
                        args = encodeArgs(top);
                    }
                }
            } catch (Exception ignored) {}
            int line = 1;
            try {
                if (!thread.frames().isEmpty() && thread.frame(0).location() != null)
                    line = thread.frame(0).location().lineNumber();
            } catch (Exception ignored) {}
            Map<String, Object> fn = new LinkedHashMap<>();
            fn.put("name", name);
            fn.put("qualname", name);
            fn.put("fid", 1);
            fn.put("line", line);
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("lane", 0);
            payload.put("fr", fr);
            payload.put("fn", fn);
            payload.put("args", args);
            payload.put("loc", mapOf("f", 1, "l", line));
            addEvent("frame.enter", "observed", payload);
        }
        // Rebuild insertion order to match current stack (root to top stored as top-first keys).
        Map<String, Integer> rebuilt = new LinkedHashMap<>();
        for (String n : names) {
            Integer fr = framesOpen.get(n);
            if (fr != null) rebuilt.put(n, fr);
        }
        framesOpen.clear();
        framesOpen.putAll(rebuilt);
    }

    private List<Object> encodeArgs(StackFrame frame) {
        List<Object> out = new ArrayList<>();
        try {
            List<LocalVariable> vars = frame.visibleVariables();
            for (LocalVariable lv : vars) {
                if (!lv.isArgument()) continue;
                Object item = new LinkedHashMap<>();
                ((Map<String, Object>) item).put("name", lv.name());
                ((Map<String, Object>) item).put("v", encValue(decodeValue(frame.getValue(lv))));
                out.add(item);
            }
        } catch (Exception ignored) {}
        return out;
    }

    @SuppressWarnings("unchecked")
    private void snapshotLocals(ThreadReference thread, int fr, Map<String, Object> loc) {
        try {
            if (thread.frameCount() == 0) return;
            StackFrame frame = thread.frame(0);
            List<LocalVariable> vars;
            try { vars = frame.visibleVariables(); } catch (AbsentInformationException e) { return; }
            for (LocalVariable lv : vars) {
                Value val;
                try { val = frame.getValue(lv); } catch (Exception e) { continue; }
                if (val instanceof ArrayReference arr) {
                    List<Object> items = arrayItems(arr);
                    String key = fr + ":" + lv.name();
                    if (!objects.containsKey(key)) {
                        int oid = nextOid++;
                        Map<String, Object> rec = new HashMap<>();
                        rec.put("oid", oid);
                        rec.put("items", items);
                        objects.put(key, rec);
                        Map<String, Object> payload = new LinkedHashMap<>();
                        payload.put("lane", 0);
                        payload.put("fr", fr);
                        payload.put("loc", loc);
                        payload.put("oid", oid);
                        payload.put("gen", 1);
                        payload.put("type", mapOf("name", typName(val), "kind", "list"));
                        payload.put("snap", snapOf(items));
                        addEvent("obj.new", "reconstructed", payload);
                    } else {
                        Map<String, Object> rec = (Map<String, Object>) objects.get(key);
                        List<Object> old = (List<Object>) rec.get("items");
                        if (!old.equals(items)) {
                            int oid = (Integer) rec.get("oid");
                            int n = Math.max(old.size(), items.size());
                            for (int i = 0; i < Math.min(n, MAX_ITEMS); i++) {
                                Object ov = i < old.size() ? old.get(i) : null;
                                Object nv = i < items.size() ? items.get(i) : null;
                                if (ov == null ? nv != null : !ov.equals(nv)) {
                                    Map<String, Object> mut = new LinkedHashMap<>();
                                    mut.put("lane", 0);
                                    mut.put("fr", fr);
                                    mut.put("loc", loc);
                                    mut.put("oid", oid);
                                    mut.put("op", "set");
                                    mut.put("path", List.of(i));
                                    mut.put("v", encValue(nv));
                                    if (ov != null) mut.put("old", encValue(ov));
                                    addEvent("obj.mut", "reconstructed", mut);
                                }
                            }
                            rec.put("items", items);
                            Map<String, Object> snap = new LinkedHashMap<>();
                            snap.put("lane", 0);
                            snap.put("fr", fr);
                            snap.put("loc", loc);
                            snap.put("oid", oid);
                            snap.put("op", "snapshot");
                            snap.put("snap", snapOf(items));
                            addEvent("obj.mut", "reconstructed", snap);
                        }
                    }
                } else if (val instanceof PrimitiveValue || val instanceof StringReference) {
                    Object decoded = decodeValue(val);
                    if (decoded instanceof Number || decoded instanceof String || decoded instanceof Boolean) {
                        String key = "var:" + fr + ":" + lv.name();
                        if (!decoded.equals(objects.get(key))) {
                            objects.put(key, decoded);
                            Map<String, Object> payload = new LinkedHashMap<>();
                            payload.put("lane", 0);
                            payload.put("fr", fr);
                            payload.put("loc", loc);
                            payload.put("scope", "local");
                            payload.put("name", lv.name());
                            payload.put("v", encValue(decoded));
                            addEvent("var.set", "observed", payload);
                        }
                    }
                }
            }
        } catch (Exception ignored) {}
    }

    private List<Object> arrayItems(ArrayReference arr) {
        List<Object> items = new ArrayList<>();
        try {
            int len = arr.length();
            List<Value> values = arr.getValues(0, Math.min(len, MAX_ITEMS));
            for (Value v : values) items.add(decodeValue(v));
        } catch (Exception ignored) {}
        return items;
    }

    private Map<String, Object> snapOf(List<Object> items) {
        List<Object> enc = new ArrayList<>();
        for (int i = 0; i < Math.min(items.size(), MAX_ITEMS); i++) enc.add(encValue(items.get(i)));
        Map<String, Object> snap = new LinkedHashMap<>();
        snap.put("kind", "list");
        snap.put("items", enc);
        snap.put("len", items.size());
        return snap;
    }

    private Object decodeValue(Value val) {
        if (val == null) return null;
        if (val instanceof IntegerValue iv) return iv.intValue();
        if (val instanceof PrimitiveValue pv) {
            try {
                if (val instanceof com.sun.jdi.BooleanValue b) return b.booleanValue();
                if (val instanceof com.sun.jdi.ByteValue b) return (int) b.byteValue();
                if (val instanceof com.sun.jdi.ShortValue s) return (int) s.shortValue();
                if (val instanceof com.sun.jdi.CharValue c) return (int) c.charValue();
                if (val instanceof com.sun.jdi.LongValue l) {
                    long n = l.longValue();
                    if (n >= Integer.MIN_VALUE && n <= Integer.MAX_VALUE) return (int) n;
                    return n;
                }
                if (val instanceof com.sun.jdi.FloatValue f) return f.floatValue();
                if (val instanceof com.sun.jdi.DoubleValue d) return d.doubleValue();
            } catch (Exception ignored) {}
            return pv.toString();
        }
        if (val instanceof StringReference s) return s.value();
        if (val instanceof ArrayReference arr) return arrayItems(arr);
        return val.type().name();
    }

    private Map<String, Object> encValue(Object v) {
        Map<String, Object> m = new LinkedHashMap<>();
        if (v == null) { m.put("t", "none"); return m; }
        if (v instanceof Boolean b) { m.put("t", "bool"); m.put("v", b); return m; }
        if (v instanceof Integer i) { m.put("t", "int"); m.put("v", i); return m; }
        if (v instanceof Long l) { m.put("t", "int"); m.put("v", l); return m; }
        if (v instanceof Number n) { m.put("t", "float"); m.put("v", n); return m; }
        if (v instanceof String s) { m.put("t", "str"); m.put("v", s.length() > 200 ? s.substring(0, 200) : s); return m; }
        if (v instanceof List<?> list) {
            m.put("t", "list");
            List<Object> items = new ArrayList<>();
            for (int i = 0; i < Math.min(list.size(), MAX_ITEMS); i++) items.add(encValue(list.get(i)));
            m.put("items", items);
            m.put("len", list.size());
            return m;
        }
        m.put("t", "str");
        m.put("v", String.valueOf(v));
        return m;
    }

    private boolean isUserLocation(Location loc) {
        if (loc == null) return false;
        try {
            String name = loc.sourceName();
            if (name != null && name.toLowerCase().equals(sourceNameLower)) return true;
        } catch (AbsentInformationException ignored) {}
        try {
            String path = loc.sourcePath();
            if (path != null) {
                String norm = path.replace('\\', '/').toLowerCase();
                if (norm.endsWith("/" + sourceNameLower) || norm.equals(sourceNameLower)) return true;
            }
        } catch (Exception ignored) {}
        try {
            String type = loc.declaringType().name();
            if (isJdk(type)) return false;
        } catch (Exception ignored) {}
        return false;
    }

    private boolean isJdk(String typeName) {
        if (typeName == null) return true;
        for (String p : JDK_PREFIXES) if (typeName.startsWith(p)) return true;
        return false;
    }

    private Map<String, Object> locOf(Location loc) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("f", 1);
        if (loc != null && loc.lineNumber() > 0) m.put("l", loc.lineNumber());
        return m;
    }

    private int currentFr(ThreadReference thread) {
        List<String> st = userStack(thread);
        if (st.isEmpty()) return 0;
        Integer fr = framesOpen.get(st.get(0));
        return fr == null ? 0 : fr;
    }

    private void closeOpenFrames() {
        List<String> names = new ArrayList<>(framesOpen.keySet());
        for (int i = names.size() - 1; i >= 0; i--) {
            String name = names.get(i);
            Integer fr = framesOpen.remove(name);
            if (fr == null) continue;
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("lane", 0);
            payload.put("fr", fr);
            payload.put("how", "return");
            if (pendingReturn.containsKey(name)) payload.put("v", encValue(pendingReturn.remove(name)));
            addEvent("frame.exit", "observed", payload);
        }
    }

    private void addSession() throws Exception {
        Map<String, Object> producer = new LinkedHashMap<>();
        producer.put("lang", "java");
        producer.put("runtime", "Java " + System.getProperty("java.version"));
        producer.put("adapter", "algoverse-java");
        producer.put("adapter_version", "0.2.0");
        producer.put("backend", "jdi");
        producer.put("capabilities", List.of("frames", "lines", "var.set", "obj.mut:reconstructed", "exceptions"));
        Map<String, Object> sess = new LinkedHashMap<>();
        sess.put("schema", "algoverse.ir");
        sess.put("version", "1.0");
        sess.put("session", UUID.randomUUID().toString());
        sess.put("created", OffsetDateTime.now().truncatedTo(ChronoUnit.SECONDS).toString());
        sess.put("producer", producer);
        sess.put("clock", mapOf("unit", "ns", "kind", "monotonic"));
        sess.put("requires", List.of());
        sess.put("options", mapOf("detail", "lines", "scope", "files", "lens", false));
        sess.put("limits", mapOf("max_events", MAX_STEPS, "values", mapOf("depth", 3, "items", MAX_ITEMS, "str_len", 200)));
        sess.put("entry", sourcePath.toString());
        addEvent("session", "observed", sess);
        Map<String, Object> src = new LinkedHashMap<>();
        src.put("fid", 1);
        src.put("path", sourcePath.toString());
        src.put("sha256", sha256(sourceText));
        src.put("lang", "java");
        src.put("text", sourceText);
        addEvent("source", "observed", src);
        addEvent("checkpoint", "reconstructed", mapOf("objects", List.of(), "lanes", List.of()));
        addEvent("lane.start", "observed", mapOf("lane", 0, "kind", "main", "name", "main"));
    }

    private void addGap(String reason, String detail) {
        addEvent("gap", "observed", mapOf("lane", 0, "reason", reason, "scope", "events", "detail", detail));
    }

    private void addEvent(String k, String p, Map<String, Object> payload) {
        Map<String, Object> ev = new LinkedHashMap<>();
        ev.put("seq", seq++);
        ev.put("k", k);
        if (!"session".equals(k)) ev.put("t", Math.max(0L, System.nanoTime() - t0));
        ev.put("p", p);
        ev.putAll(payload);
        events.add(toJson(ev) + "\n");
    }

    private static Thread pump(InputStream in, OutputStream out) {
        Thread t = new Thread(() -> {
            try (InputStream src = in) { src.transferTo(out); } catch (Exception ignored) {}
        }, "algoverse-java-pump");
        t.setDaemon(true);
        t.start();
        return t;
    }

    private static List<String> reverse(List<String> xs) {
        List<String> out = new ArrayList<>(xs);
        java.util.Collections.reverse(out);
        return out;
    }

    private static String typName(Value v) {
        try { return v.type().name(); } catch (Exception e) { return "array"; }
    }

    private static String quote(String s) {
        if (s.indexOf(' ') < 0 && s.indexOf('"') < 0) return s;
        return "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"") + "\"";
    }

    private static String sha256(String text) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        byte[] d = md.digest(text.getBytes(StandardCharsets.UTF_8));
        StringBuilder sb = new StringBuilder(64);
        for (byte b : d) sb.append(String.format("%02x", b));
        return sb.toString();
    }

    private static Map<String, Object> mapOf(Object... kv) {
        Map<String, Object> m = new LinkedHashMap<>();
        for (int i = 0; i + 1 < kv.length; i += 2) m.put(String.valueOf(kv[i]), kv[i + 1]);
        return m;
    }

    @SuppressWarnings("unchecked")
    private static String toJson(Object v) {
        if (v == null) return "null";
        if (v instanceof Boolean || v instanceof Number) return String.valueOf(v);
        if (v instanceof String s) return jsonString(s);
        if (v instanceof Path p) return jsonString(p.toString());
        if (v instanceof List<?> list) {
            StringBuilder sb = new StringBuilder();
            sb.append('[');
            for (int i = 0; i < list.size(); i++) {
                if (i > 0) sb.append(',');
                sb.append(toJson(list.get(i)));
            }
            sb.append(']');
            return sb.toString();
        }
        if (v instanceof Map<?, ?> map) {
            StringBuilder sb = new StringBuilder();
            sb.append('{');
            boolean first = true;
            for (Map.Entry<?, ?> e : map.entrySet()) {
                if (!first) sb.append(',');
                first = false;
                sb.append(jsonString(String.valueOf(e.getKey()))).append(':').append(toJson(e.getValue()));
            }
            sb.append('}');
            return sb.toString();
        }
        return jsonString(String.valueOf(v));
    }

    private static String jsonString(String s) {
        StringBuilder sb = new StringBuilder(s.length() + 8);
        sb.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': sb.append("\\\""); break;
                case '\\': sb.append("\\\\"); break;
                case '\n': sb.append("\\n"); break;
                case '\r': sb.append("\\r"); break;
                case '\t': sb.append("\\t"); break;
                default:
                    if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
                    else sb.append(c);
            }
        }
        sb.append('"');
        return sb.toString();
    }
}
