/**
 * Real JDI tracer for the Algoverse Java IR v1 adapter.
 * Launches the user program under the JDWP connector and emits JSONL IR events.
 * This is not a source-level fake.
 */
import java.util.Arrays;
import com.sun.jdi.InterfaceType;
import com.sun.jdi.AbsentInformationException;
import com.sun.jdi.ArrayReference;
import com.sun.jdi.ArrayType;
import com.sun.jdi.Bootstrap;
import com.sun.jdi.ClassType;
import com.sun.jdi.Field;
import com.sun.jdi.IntegerValue;
import com.sun.jdi.LocalVariable;
import com.sun.jdi.Location;
import com.sun.jdi.Method;
import com.sun.jdi.ObjectReference;
import com.sun.jdi.PrimitiveValue;
import com.sun.jdi.ReferenceType;
import com.sun.jdi.StackFrame;
import com.sun.jdi.StringReference;
import com.sun.jdi.ThreadGroupReference;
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
import com.sun.jdi.event.LocatableEvent;
import com.sun.jdi.event.StepEvent;
import com.sun.jdi.event.ThreadStartEvent;
import com.sun.jdi.event.VMDeathEvent;
import com.sun.jdi.event.VMDisconnectEvent;
import com.sun.jdi.request.BreakpointRequest;
import com.sun.jdi.request.ClassPrepareRequest;
import com.sun.jdi.request.EventRequest;
import com.sun.jdi.request.EventRequestManager;
import com.sun.jdi.request.ExceptionRequest;
import com.sun.jdi.request.VMDeathRequest;
import com.sun.jdi.request.MethodEntryRequest;
import com.sun.jdi.request.MethodExitRequest;
import com.sun.jdi.request.StepRequest;
import com.sun.jdi.request.ThreadStartRequest;

import java.io.BufferedOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayDeque;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.LinkedHashSet;
import java.util.Deque;
import java.util.ArrayList;
import java.util.BitSet;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class JavaTrace {
    private static final int MAX_STEPS = 20000;
    /** Arrays read from the program at one stop. Each read is a round trip, and a 2-D array reads one per row. */
    private static final int MAX_ARRAY_READS = 128;
    /** Seconds the debugger may spend on a run before the rest of it goes untraced. */
    private static final double TRACE_BUDGET_S = traceBudget();
    private int arrayReads = 0;
    /** Instruction steps spent inside one-line loops, under a millisecond each. */
    private static final int MAX_FINE_STEPS = 30000;
    private int fineSteps = 0;
    private static final int MAX_ITEMS = 256;
    private static final int MAX_OBJECTS = 5000;
    private static final int BUCKET_BLOCK = 64;
    private static final java.util.regex.Pattern OPTIONAL_TYPE = java.util.regex.Pattern.compile("java\\.util\\.Optional(Int|Long|Double)?");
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
    private final boolean interactive;
    private double timeoutS = 0;
    /** Seconds after which recording stops and the program runs on untraced; 0 means no such limit. */
    private double recordS = 0;
    private boolean timedOut = false;
    private final List<String> events = new ArrayList<>();
    private final long t0 = System.nanoTime();
    private int seq = 0;
    private int nextFr = 1;
    private int nextOid = 1;
    /** Open user frames, root first. Recursion repeats a name. */
    private final List<OpenFrame> framesOpen = new ArrayList<>();
    private record OpenFrame(String name, int fr) {}
    /** A reference to a user object: encoded as {t:ref}, never as its contents. */
    private record Ref(int oid, String type) {}
    /** A machinery object (lambda, stream, iterator) that holds no program value. */
    private record Handle(String type) {}
    private final Set<String> unreadTypes = new HashSet<>();
    private boolean handlesSkipped;
    private boolean objectsCapped = false;
    private boolean itemsCapped = false;
    private final Map<Long, UserObject> userObjects = new HashMap<>();
    private final Map<Long, ObjectReference> pendingObjects = new LinkedHashMap<>();
    private final Set<Long> walked = new HashSet<>();
    private final class UserObject {
        final int oid = nextOid++;
        final Map<String, Object> attrs = new HashMap<>();
    }
    /**
     * Skipping reads that cannot have changed. Between two stops in one frame the program ran only
     * the code of the earlier stop's line, and that line's bytecode (read from the class file) says
     * which locals it can store to and whether it can write the heap. Anything else is read again.
     * Off for good once a second thread, a cycle or an unreadable class file makes that unsound.
     */
    private boolean gating = System.getenv("ALGOVERSE_JDI_FULL_READS") == null;
    private final ReadAhead ahead = new ReadAhead(System.getenv("ALGOVERSE_JDI_SERIAL_READS") == null);
    private ThreadReference mainThread;
    private final Map<Integer, FrameState> frameStates = new HashMap<>();
    private final Map<String, Map<String, MethodFacts>> classFacts = new HashMap<>();
    private boolean stackKnown;
    private List<String> stackNames = List.of();
    private Method stackTop;
    private int lastStopFr = -1;
    private Method lastStopMethod;
    private int lastStopLine;
    private int curFr = 0;
    /** The statement whose effects are being recorded. */
    private Map<String, Object> curLoc = Map.of("f", 1);
    /** Where the debugger is stopped while it records them: usually the next statement. */
    private Map<String, Object> stopLoc = Map.of("f", 1);
    private final Map<Integer, Integer> lastLineAt = new HashMap<>();
    private final Map<Integer, Map<String, LocalVariable>> visibleLocals = new HashMap<>();
    private static final Object NULL_VALUE = new Object();
    // An unchanged object still has a new observation boundary. Keep that
    // separate from the event which last supplied its contents.
    private final Map<Integer, Map<String, Object>> lastSample = new HashMap<>();
    private final Map<Integer, Integer> lastState = new HashMap<>();
    private Map<String, Object> sample;
    private Set<Integer> seeing;
    private final Map<String, Object> objects = new HashMap<>();
    private final Map<Long, Map<String, Object>> identities = new HashMap<>();
    private final Set<Long> expanding = new HashSet<>();
    private final Map<ReferenceType, Map<String, Field>> fieldIndexes = new HashMap<>();
    private final Map<ReferenceType, List<Field>> objectFields = new HashMap<>();
    private final Map<ReferenceType, List<Field>> staticFields = new HashMap<>();
    /** Boxed primitives never change, so each is read once. The mirror is held so its id stays valid. */
    private final Map<Long, Object[]> boxes = new HashMap<>();
    private boolean uncaught = false;  // an exception nothing in the main thread caught
    private int steps = 0;
    /** Lines stepped by instruction, and where each frame depth last stopped on one. */
    private Set<Integer> fineLines;
    private Set<Integer> repeatingLines;  // of those, the ones recorded change by change
    private final Map<Method, byte[]> bytecodes = new HashMap<>();
    private final Map<Integer, Location> onLoopLine = new HashMap<>();
    private final Map<Integer, Integer> inScope = new HashMap<>();
    private StepRequest stepping;
    private BreakpointRequest exitRequest;
    private boolean capped = false;
    private boolean failed = false;  // the tracer itself threw and stopped following
    private boolean incomplete = false;
    private boolean detached = false;  // the VM disappeared without a VMDeath event
    private boolean anotherThreadReported = false;
    private String sourceNameLower;

    public JavaTrace(Path outPath, Path sourcePath, String mainClass, String classPath, List<String> userArgs, Path stdinPath, boolean interactive)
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
        this.interactive = interactive;
    }

    public static void main(String[] args) throws Exception {
        Path out = null;
        Path source = null;
        String mainClass = null;
        String cp = ".";
        Path stdin = null;
        boolean interactive = false;
        double timeoutS = 0;
        double recordS = 0;
        List<String> rest = new ArrayList<>();
        for (int i = 0; i < args.length; i++) {
            if ("--out".equals(args[i]) && i + 1 < args.length) out = Path.of(args[++i]);
            else if ("--source".equals(args[i]) && i + 1 < args.length) source = Path.of(args[++i]);
            else if ("--main".equals(args[i]) && i + 1 < args.length) mainClass = args[++i];
            else if ("--cp".equals(args[i]) && i + 1 < args.length) cp = args[++i];
            else if ("--stdin".equals(args[i]) && i + 1 < args.length) stdin = Path.of(args[++i]);
            else if ("--interactive".equals(args[i])) interactive = true;
            else if ("--timeout-s".equals(args[i]) && i + 1 < args.length) timeoutS = Double.parseDouble(args[++i]);
            else if ("--record-s".equals(args[i]) && i + 1 < args.length) recordS = Double.parseDouble(args[++i]);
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
        JavaTrace tracer = new JavaTrace(out, source, mainClass, cp, rest, stdin, interactive);
        tracer.timeoutS = timeoutS;
        tracer.recordS = recordS;
        int rc = tracer.run();
        System.exit(rc);
    }

    private int run() throws Exception {
        addSession();
        LaunchingConnector conn = Bootstrap.virtualMachineManager().defaultConnector();
        Map<String, Connector.Argument> cargs = conn.defaultArguments();
        // JDI builds one command string and splits it again, which loses quotes, tabs and empty arguments.
        // The main class and the program's arguments go through an @argument file the java launcher reads itself.
        Path argFile = Files.createTempFile("algoverse-args", ".txt");
        argFile.toFile().deleteOnExit();
        StringBuilder lines = new StringBuilder(mainClass).append('\n');
        for (String a : userArgs) lines.append(argFileQuote(a)).append('\n');
        Files.write(argFile, lines.toString().getBytes(Charset.forName(System.getProperty("native.encoding", Charset.defaultCharset().name()))));
        String at = "@" + argFile;
        cargs.get("main").setValue(at.indexOf(' ') < 0 ? at : "\"" + at + "\"");
        String cpArg = classPath.contains(" ") ? "\"" + classPath + "\"" : classPath;
        cargs.get("options").setValue("-cp " + cpArg);
        cargs.get("suspend").setValue("true");
        VirtualMachine vm = conn.launch(cargs);
        Process proc = vm.process();
        // JDI gives the debuggee a pipe, not the terminal. A file is copied in.
        // With no file, the tracer's own stdin (the user's terminal, or a pipe
        // the CLI did not already spool) is forwarded, then closed at EOF.
        Thread inT = new Thread(() -> {
            try (InputStream in = stdinPath != null ? Files.newInputStream(stdinPath) : System.in) {
                OutputStream dest = proc.getOutputStream();
                // The pipe to the debuggee is buffered. Flush each chunk, or a line typed
                // at a terminal waits for an end-of-input that a terminal never sends.
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) != -1) {
                    dest.write(buf, 0, n);
                    dest.flush();
                }
                dest.close();
            } catch (Exception ignored) {}
        }, "algoverse-java-stdin");
        inT.setDaemon(true);
        inT.start();
        Thread outT = pump(proc.getInputStream(), System.out);
        Thread errT = pump(proc.getErrorStream(), System.err);
        int exit = 0;
        boolean complete = true;
        boolean died = false;  // the VM announced its death (VMDeath)
        try {
            EventRequestManager erm = vm.eventRequestManager();
            ClassPrepareRequest cpr = erm.createClassPrepareRequest();
            cpr.setSuspendPolicy(EventRequest.SUSPEND_ALL);
            cpr.enable();
            // Hold the VM at its death, so the requests can be removed while it is alive (releaseRequests).
            VMDeathRequest vdr = erm.createVMDeathRequest();
            vdr.setSuspendPolicy(EventRequest.SUSPEND_ALL);
            vdr.enable();
            // No vm.resume() here: the queued VMStartEvent set resumes the VM.
            // A second resume would, under load, release the class-prepare
            // suspension and let the program run before the breakpoint exists.
            boolean started = false;
            boolean disconnected = false;
            long quietSince = System.nanoTime();
            final long startedAt = System.nanoTime();
            while (!disconnected) {
                if (timeoutS > 0 && (System.nanoTime() - startedAt) / 1e9 > timeoutS) {
                    // The caller asked for a wall-clock limit: say so, then end the program below.
                    timedOut = true;
                    complete = false;
                    addGap("timeout", "timeout=" + timeoutS + "s expired; the program was stopped");
                    break;
                }
                EventSet set = vm.eventQueue().remove(500);
                if (set == null) {
                    if (!proc.isAlive()) {
                        disconnected = true;
                        break;
                    }
                    long quietMs = (System.nanoTime() - quietSince) / 1_000_000L;
                    // Past the cap there are no events to wait for.
                    if (!capped && quietMs > (interactive ? 3_600_000L : 15000L)) {
                        complete = false;
                        addGap("timeout", "timed out waiting for a JDI event");
                        break;
                    }
                    continue;
                }
                quietSince = System.nanoTime();
                boolean resume = true;
                ahead.stop();
                for (Event ev : set) {
                    if (ev instanceof VMDeathEvent || ev instanceof VMDisconnectEvent) {
                        disconnected = true;
                        resume = ev instanceof VMDeathEvent;
                        if (resume) {
                            died = true;
                            releaseRequests(erm);
                        }
                        continue;
                    }
                    if (ev instanceof com.sun.jdi.event.ClassPrepareEvent cpe) {
                        ReferenceType rt = cpe.referenceType();
                        if (rt.name().equals(mainClass) || rt.name().endsWith("." + mainClass)) {
                            installMainBreakpoint(erm, rt);
                        }
                        continue;
                    }
                    if (ev instanceof ThreadStartEvent) {
                        gating = false;
                        continue;
                    }
                    if (ev instanceof LocatableEvent le && mainThread != null && !mainThread.equals(le.thread())
                            && !(ev instanceof BreakpointEvent atExit && atExit.request() == exitRequest)) {
                        // Another thread's call put on the main lane would read as main leaving and being entered again.
                        anotherThread();
                        continue;
                    }
                    if (ev instanceof BreakpointEvent bp) {
                        if (bp.request() == exitRequest) {
                            onExit(bp.thread());
                        } else if (!started) {
                            started = true;
                            mainThread = bp.thread();
                            cpr.disable();
                            setupRequests(erm, bp.thread(), bp.location().declaringType());
                            onUserStop(bp.thread(), bp.location(), false);
                        }
                        continue;
                    }
                    if (ev instanceof ExceptionEvent ex) {
                        onException(ex);
                        continue;
                    }
                    if (capped) continue;
                    if (ev instanceof StepEvent step && !atStop(step, erm)) continue;
                    if (ev instanceof MethodEntryEvent || ev instanceof MethodExitEvent || ev instanceof StepEvent) {
                        // Every one of these snapshots the frame, so all of them count.
                        double spent = (System.nanoTime() - startedAt) / 1e9;
                        boolean late = spent > TRACE_BUDGET_S;
                        boolean outOfTime = recordS > 0 && spent > recordS;
                        if (++steps > MAX_STEPS || late || outOfTime) {
                            capped = true;
                            complete = false;
                            if (outOfTime) {
                                addGap("timeout", "stopped recording after " + steps + " debugger events: the "
                                    + recordS + " s recording budget was used; the program ran on untraced");
                            } else {
                                addGap("max_events", late
                                    ? "stopped after " + steps + " debugger events: " + (long) TRACE_BUDGET_S + " s of tracing were used"
                                    : "stopped after " + MAX_STEPS + " debugger events");
                            }
                            // Let the program finish at full speed.
                            erm.deleteEventRequests(new ArrayList<>(erm.stepRequests()));
                            erm.deleteEventRequests(new ArrayList<>(erm.methodEntryRequests()));
                            erm.deleteEventRequests(new ArrayList<>(erm.methodExitRequests()));
                            continue;
                        }
                    }
                    if (ev instanceof MethodEntryEvent me) {
                        if (isUserLocation(me.location())) {
                            onUserStop(me.thread(), me.location(), false);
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
                        if (isUserLocation(se.location())) {
                            onUserStop(se.thread(), se.location(), true);
                        }
                    }
                }
                // The set holding VMDeath is resumed too: left suspended, the
                // program's JVM sits for about two seconds before exiting.
                if (resume) {
                    try { set.resume(); } catch (com.sun.jdi.VMDisconnectedException ignored) {}
                }
            }
            if (disconnected && !died && !timedOut) {
                detached = true;
                complete = false;
                addGap("detached", "the program's JVM ended without announcing it (killed or crashed); its last steps may be missing");
            }
        } catch (Exception ex) {
            failed = true;
            complete = false;
            addGap("tracer_error", "tracing stopped after an internal error");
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
                if (timedOut && proc.isAlive()) {
                    proc.destroyForcibly();
                }
                // Disconnect before waiting: a finished JVM holds its exit for
                // about two seconds while a debugger is still attached. A JVM that
                // announced its death has had its requests removed already; any
                // other path removes them here, for the same reason.
                if (!died) {
                    try { releaseRequests(vm.eventRequestManager()); } catch (Exception ignored) {}
                }
                try { vm.dispose(); } catch (Exception ignored) {}
                if (proc.isAlive()) {
                    proc.waitFor();
                }
                exit = timedOut ? 124 : proc.exitValue();
            } catch (Exception ignored) {
                try { exit = proc.exitValue(); } catch (Exception ignored2) { exit = 0; }
            }
            // Drain stdout/stderr fully after the debuggee exits. A short join
            // under CI load can drop the program's last #s/#r lines, which the
            // oracle then reports as "program behaviour differs".
            outT.join();
            errT.join();
            try { System.out.flush(); System.err.flush(); } catch (Exception ignored) {}
        }
        String outcome = timedOut ? "timeout" : failed ? "tracer_error" : detached ? "detached" : (uncaught && exit != 0) ? "exception" : "return";
        Map<String, Object> end = new LinkedHashMap<>();
        end.put("outcome", outcome);
        end.put("complete", complete && !incomplete);
        end.put("events", events.size() + 1);
        end.put("dropped", 0);
        end.put("exit_code", exit);
        addEvent("session.end", "observed", end);
        Files.write(outPath, String.join("", events).getBytes(StandardCharsets.UTF_8));
        return exit;
    }

    /**
     * Removes every request. Left in place, the JDWP agent removes them itself when the debugger
     * detaches, and removing a step request from a VM that has since died aborts it
     * (JVMTI_ERROR_WRONG_PHASE, exit 134): a program that ended normally would be reported as crashed.
     */
    private static void releaseRequests(EventRequestManager erm) {
        erm.deleteEventRequests(new ArrayList<>(erm.stepRequests()));
        erm.deleteEventRequests(new ArrayList<>(erm.methodEntryRequests()));
        erm.deleteEventRequests(new ArrayList<>(erm.methodExitRequests()));
        erm.deleteEventRequests(new ArrayList<>(erm.exceptionRequests()));
        erm.deleteEventRequests(new ArrayList<>(erm.threadStartRequests()));
        erm.deleteEventRequests(new ArrayList<>(erm.classPrepareRequests()));
        erm.deleteAllBreakpoints();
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

    /** Whether a thread is the JVM's own (reference handler, finalizer, cleaner): its group leads up to "system" without passing through "main", where user threads live. */
    private static boolean inSystemGroup(ThreadReference thread) {
        boolean system = false;
        for (ThreadGroupReference g = thread.threadGroup(); g != null; g = g.parent()) {
            if ("main".equals(g.name())) return false;
            if ("system".equals(g.name())) system = true;
        }
        return system;
    }

    private void setupRequests(EventRequestManager erm, ThreadReference thread, ReferenceType userType) {
        watchExit(userType.virtualMachine(), erm);
        // Any other thread may write what a stop would skip reading.
        ThreadStartRequest tsr = erm.createThreadStartRequest();
        tsr.setSuspendPolicy(EventRequest.SUSPEND_NONE);
        tsr.enable();
        // A thread started before this stop (by a static initializer, say) sends no ThreadStart event later.
        try {
            for (ThreadReference other : thread.virtualMachine().allThreads()) {
                if (!other.equals(thread) && !inSystemGroup(other)) anotherThread();
            }
        } catch (Exception e) { gating = false; }
        ExceptionRequest er = erm.createExceptionRequest(null, true, true);
        er.setSuspendPolicy(EventRequest.SUSPEND_ALL);
        er.enable();
        // Entry and exit are limited to the user class. An unfiltered request
        // suspends on every JDK call, including Scanner, and those events were
        // not arriving back in main.
        MethodEntryRequest mer = erm.createMethodEntryRequest();
        for (String p : JDK_PREFIXES) mer.addClassExclusionFilter(p + "*");
        mer.setSuspendPolicy(EventRequest.SUSPEND_EVENT_THREAD);
        mer.enable();
        MethodExitRequest mxr = erm.createMethodExitRequest();
        for (String p : JDK_PREFIXES) mxr.addClassExclusionFilter(p + "*");
        mxr.setSuspendPolicy(EventRequest.SUSPEND_EVENT_THREAD);
        mxr.enable();
        for (StepRequest old : new ArrayList<>(erm.stepRequests())) old.disable();
        // Step into the user's own methods so a comparison inside a helper is
        // recorded. JDK frames stay out via the exclusion filters below.
        fineLines = oneLineLoops(sourceText);
        repeatingLines = repeatingLines(sourceText);
        fineLines.addAll(repeatingLines);
        // A program that starts on a shared line may never leave it, and a line step would not stop again.
        int size = StepRequest.STEP_LINE;
        try {
            Location start = thread.frame(0).location();
            if (fineLines.contains(start.lineNumber())) {
                size = StepRequest.STEP_MIN;
                onLoopLine.put(thread.frameCount(), start);
                inScope.put(thread.frameCount(), variablesInScope(thread));
            }
        } catch (Exception e) {
            unrecorded("the location of the first statement");
        }
        StepRequest sr = erm.createStepRequest(thread, size, StepRequest.STEP_INTO);
        // JDI patterns need the wildcard: a bare "java." excludes nothing.
        for (String p : JDK_PREFIXES) sr.addClassExclusionFilter(p + "*");
        sr.setSuspendPolicy(EventRequest.SUSPEND_EVENT_THREAD);
        sr.enable();
        stepping = sr;
    }

    /** System.exit ends the program under its open frames, so it is watched for. */
    private void watchExit(VirtualMachine vm, EventRequestManager erm) {
        for (ReferenceType runtime : vm.classesByName("java.lang.Runtime")) {
            for (Method exit : runtime.methodsByName("exit", "(I)V")) {
                exitRequest = erm.createBreakpointRequest(exit.location());
                exitRequest.setSuspendPolicy(EventRequest.SUSPEND_EVENT_THREAD);
                exitRequest.enable();
            }
        }
    }

    /** Every open frame is left without returning, as when an exception nothing catches passes it. */
    private void onExit(ThreadReference thread) {
        if (capped || framesOpen.isEmpty()) return;
        Integer status = null;
        try {
            List<StackFrame> stack = thread.frames();
            if (stack.get(0).getArgumentValues().get(0) instanceof com.sun.jdi.IntegerValue code) status = code.value();
            // What the program stored on the line that exits has not been seen yet.
            for (int i = 0; i < stack.size() && thread.name().equals("main"); i++) {
                Location loc = stack.get(i).location();
                if (!isUserLocation(loc)) continue;
                int fr = currentFr(thread);
                walked.clear();
                beginSample(fr, loc);
                snapshotStatics(loc.declaringType(), fr, curLoc);
                snapshotLocals(thread, i, fr, curLoc);
                drainObjects();
                break;
            }
        } catch (Exception e) {
            unrecorded("the state at System.exit");
        }
        for (int i = framesOpen.size() - 1; i >= 0; i--) {
            int fr = framesOpen.remove(i).fr();
            forgetFrame(fr);
            Map<String, Object> payload = mapOf("lane", 0, "fr", fr, "how", "unwind");
            if (status != null) payload.put("x", mapOf("java", mapOf("exit", status)));
            addEvent("frame.exit", "observed", payload);
        }
    }

    private static final Pattern LOOP_HEAD = Pattern.compile("\\b(?:for|while)\\s*\\(");
    private static final Pattern NOT_CODE =
        Pattern.compile("\"(?:\\\\.|[^\"\\\\])*\"|'(?:\\\\.|[^'\\\\])*'|/\\*.*?\\*/|//.*");

    /** Line numbers where a loop's body shares the header's line. */
    private static Set<Integer> oneLineLoops(String text) {
        Set<Integer> found = new HashSet<>();
        String[] lines = text.split("\n", -1);
        for (int i = 0; i < lines.length; i++) {
            String code = NOT_CODE.matcher(lines[i]).replaceAll("_");
            Matcher head = LOOP_HEAD.matcher(code);
            while (head.find()) {
                int depth = 1, at = head.end();
                for (; at < code.length() && depth > 0; at++) {
                    depth += code.charAt(at) == '(' ? 1 : code.charAt(at) == ')' ? -1 : 0;
                }
                if (depth > 0) continue;
                String rest = code.substring(at).replaceAll("[\\s_]+$", "").strip();
                if (!rest.isEmpty() && rest.charAt(0) != ';' && !rest.equals("{")) found.add(i + 1);
            }
        }
        return found;
    }

    private static final Pattern CALL = Pattern.compile(
        "(?<![\\w$])(?!(?:if|for|while|switch|catch|return|synchronized)\\b)[A-Za-z_$][\\w$]*\\s*\\(");
    private static final Pattern WRITE = Pattern.compile(
        "([A-Za-z_$][\\w$.]*(?:\\s*\\[[^\\]]*\\])*)\\s*(?:(?:[-+*/%&|^]|<<|>>>?)?=(?!=)|\\+\\+|--)");

    /**
     * Line numbers where one statement can hide what another did: two of them
     * make calls, or two write the same place. A swap written on one line
     * writes different places, so it is still seen as one swap.
     */
    private static Set<Integer> repeatingLines(String text) {
        Set<Integer> found = new HashSet<>();
        String[] lines = text.split("\n", -1);
        for (int i = 0; i < lines.length; i++) {
            int calling = 0;
            Set<String> written = new HashSet<>();
            for (String statement : statements(NOT_CODE.matcher(lines[i]).replaceAll("_"))) {
                if (CALL.matcher(statement).find()) calling++;
                Set<String> here = new HashSet<>();
                Matcher write = WRITE.matcher(statement);
                while (write.find()) here.add(write.group(1).replaceAll("\\s", ""));
                for (String place : here) if (!written.add(place)) found.add(i + 1);
            }
            if (calling > 1) found.add(i + 1);
        }
        return found;
    }

    /** The statements of one line. The ';' of a for header does not end one; one in a lambda body does. */
    private static List<String> statements(String code) {
        List<String> out = new ArrayList<>();
        Deque<Integer> outer = new ArrayDeque<>();
        int parens = 0, from = 0;
        for (int i = 0; i < code.length(); i++) {
            char c = code.charAt(i);
            if (c == '(') parens++;
            else if (c == ')') parens--;
            else if (c == '{') { outer.push(parens); parens = 0; }
            else if (c == '}') parens = outer.isEmpty() ? 0 : outer.pop();
            else if (c == ';' && parens == 0) {
                out.add(code.substring(from, i));
                from = i + 1;
            }
        }
        out.add(code.substring(from));
        return out;
    }

    /** Whether the instruction at {@code at} can change a variable or an object. */
    private boolean changesState(Location at) {
        if (!at.virtualMachine().canGetBytecodes()) return false;
        byte[] code = bytecodes.computeIfAbsent(at.method(), Method::bytecodes);
        long index = at.codeIndex();
        if (index < 0 || index >= code.length) return false;
        int op = code[(int) index] & 0xff;
        return (op >= 0x36 && op <= 0x56)     // local and array stores
            || op == 0x84 || op == 0xc4       // iinc, wide
            || op == 0xb3 || op == 0xb5       // putstatic, putfield
            || (op >= 0xb6 && op <= 0xba);    // invoke
    }

    /**
     * A line step stops once for a line, however many statements or iterations
     * it holds. Such a line is stepped by instruction: a jump back within it is
     * a new stop, and what an instruction changed is recorded right after it.
     * Returns false for the instructions in between.
     */
    private boolean atStop(StepEvent se, EventRequestManager erm) {
        Location loc = se.location();
        boolean fine = ((StepRequest) se.request()).size() == StepRequest.STEP_MIN;
        int depth;
        try { depth = se.thread().frameCount(); } catch (Exception e) { return true; }
        if (fine && ++fineSteps == MAX_FINE_STEPS) {
            incomplete = true;
            addGap("max_events", "later statements or loop iterations sharing one line were not recorded one by one");
            fineLines.clear();
        }
        boolean fineLine = isUserLocation(loc) && fineLines.contains(loc.lineNumber());
        Location last = fineLine ? onLoopLine.put(depth, loc) : onLoopLine.remove(depth);
        if (fineLine != fine) restep(erm, se.thread(), fineLine ? StepRequest.STEP_MIN : StepRequest.STEP_LINE);
        boolean sameLine = fineLine && last != null && last.method().equals(loc.method())
            && last.lineNumber() == loc.lineNumber();
        int visible = fineLine ? variablesInScope(se.thread()) : 0;
        Integer before = inScope.put(depth, visible);
        if (!sameLine) return true;
        int fr = framesOpen.isEmpty() ? 0 : framesOpen.get(framesOpen.size() - 1).fr();
        if (loc.codeIndex() < last.codeIndex()) {
            lastLineAt.remove(fr);
            return true;
        }
        // A variable of a loop body exists only there: record it as it appears.
        boolean changed = repeatingLines.contains(loc.lineNumber()) && changesState(last);
        if (changed || (before != null && visible > before)) {
            walked.clear();
            snapshotFrame(se.thread(), loc, fr);
        }
        return false;
    }

    private static int variablesInScope(ThreadReference thread) {
        try {
            return thread.frame(0).visibleVariables().size();
        } catch (Exception e) {
            return 0;
        }
    }

    private void restep(EventRequestManager erm, ThreadReference thread, int size) {
        erm.deleteEventRequest(stepping);
        stepping = erm.createStepRequest(thread, size, StepRequest.STEP_INTO);
        for (String p : JDK_PREFIXES) stepping.addClassExclusionFilter(p + "*");
        stepping.setSuspendPolicy(EventRequest.SUSPEND_EVENT_THREAD);
        stepping.enable();
    }

    private void onException(ExceptionEvent ev) {
        lastStopFr = -1;
        stackKnown = false;
        Location catchLoc = ev.catchLocation();
        boolean thrownHere = isUserLocation(ev.location());
        boolean caughtHere = catchLoc != null && isUserLocation(catchLoc);
        if (catchLoc == null && ev.thread().name().equals("main")) uncaught = true;
        // The JDK throws and catches its own exceptions; those are not the program's.
        if (capped || (catchLoc != null && !thrownHere && !caughtHere)) return;
        String typeName = "Throwable";
        String msg = null;  // stated only when read: an exception may have none
        try {
            ObjectReference ex = ev.exception();
            if (ex != null) {
                typeName = ex.referenceType().name();
                int dot = typeName.lastIndexOf('.');
                if (dot >= 0) typeName = typeName.substring(dot + 1);
                try {
                    Value v = ex.getValue(ex.referenceType().fieldByName("detailMessage"));
                    if (v instanceof StringReference s) msg = s.value();
                } catch (Exception e) { unrecorded("an exception's message"); }
            }
        } catch (Exception e) { unrecorded("an exception's type"); }
        int fr = currentFr(ev.thread());
        if (thrownHere && fr != 0) {
            walked.clear();
            snapshotFrame(ev.thread(), ev.location(), fr);
        }
        Map<String, Object> exc = new LinkedHashMap<>();
        exc.put("type", typeName);
        if (msg != null) exc.put("msg", msg);
        Map<String, Object> raise = new LinkedHashMap<>();
        raise.put("lane", 0);
        raise.put("fr", fr);
        // Thrown inside a library: the program's line is the one that called it.
        raise.put("loc", thrownHere ? locOf(ev.location()) : stopLoc);
        raise.put("exc", exc);
        addEvent("exc.raise", "observed", raise);
        if (caughtHere) {
            int at = catchingFrame(ev.thread(), catchLoc.method());
            if (at >= 0) {
                for (int i = framesOpen.size() - 1; i > at; i--) emitUnwind(framesOpen.remove(i).fr());
                fr = framesOpen.get(at).fr();
                curFr = fr;
            }
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("lane", 0);
            payload.put("fr", fr);
            payload.put("loc", locOf(catchLoc));
            payload.put("exc", exc);
            addEvent("exc.handled", "observed", payload);
        }
    }

    private void onMethodExit(MethodExitEvent ev) {
        lastStopFr = -1;
        stackKnown = false;
        if (framesOpen.isEmpty()) return;
        OpenFrame top = framesOpen.get(framesOpen.size() - 1);
        if (!top.name().equals(frameName(ev.method()))) return;
        framesOpen.remove(framesOpen.size() - 1);
        walked.clear();
        snapshotFrame(ev.thread(), ev.location(), top.fr());
        String name = ev.method().name();
        Object rv = "<init>".equals(name) || "<clinit>".equals(name) ? null : decodeValue(ev.returnValue());
        drainObjects();
        emitExit(top.fr(), rv);
    }

    /** The open frame that holds the handler, or -1 when the two stacks disagree. */
    private int catchingFrame(ThreadReference thread, Method handler) {
        int below = 0, at = -1;
        try {
            for (StackFrame frame : thread.frames()) {
                Location loc = frame.location();
                if (loc == null || !isUserLocation(loc)) continue;
                if (at < 0 && loc.method().equals(handler)) at = 0;
                else if (at >= 0) below++;
            }
        } catch (Exception ignored) { return -1; }
        return at >= 0 && below < framesOpen.size() ? below : -1;
    }

    private void forgetFrame(int fr) {
        Map<String, LocalVariable> locals = visibleLocals.remove(fr);
        if (locals != null) for (String name : locals.keySet()) forgetLocal(fr, name);
        forgetLocal(fr, "this");
        lastLineAt.remove(fr);
        frameStates.remove(fr);
    }

    private boolean forgetLocal(int fr, String name) {
        boolean bound = objects.remove("ref:" + fr + ":" + name) != null;
        return (objects.remove("var:" + fr + ":" + name) != null) || bound;
    }

    private void emitUnwind(int fr) {
        forgetFrame(fr);
        addEvent("frame.exit", "observed", mapOf("lane", 0, "fr", fr, "how", "unwind"));
    }

    private void emitExit(int fr, Object returned) {
        forgetFrame(fr);
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("lane", 0);
        payload.put("fr", fr);
        payload.put("how", "return");
        if (returned != null) payload.put("v", encValue(returned));
        addEvent("frame.exit", "observed", payload);
    }

    private static String frameName(Method m) {
        String n = m.name();
        if (!"<init>".equals(n) && !"<clinit>".equals(n)) return n;
        String type = m.declaringType().name();
        return type.substring(Math.max(type.lastIndexOf('.'), type.lastIndexOf('$')) + 1);
    }

    /**
     * A step stays in the frame it was in unless a call, a return or a throw came first, and each of
     * those is its own event. So the open user frames of the last stop still hold.
     */
    private void onUserStop(ThreadReference thread, Location loc, boolean step) {
        List<String> stack;
        if (step && gating && stackKnown && loc.method() != null && loc.method().equals(stackTop)) {
            stack = stackNames;
        } else {
            stack = userStack(thread);
            stackNames = stack;
            stackTop = loc.method();
            stackKnown = !stack.isEmpty();
        }
        walked.clear();
        syncFrames(thread, stack);
        if (stack.isEmpty()) return;
        int fr = framesOpen.isEmpty() ? 0 : framesOpen.get(framesOpen.size() - 1).fr();
        Gate gate = gateFor(loc, fr, loc.lineNumber());
        snapshotFrame(thread, loc, fr, gate);
        int line = loc.lineNumber();
        if (line > 0 && !Integer.valueOf(line).equals(lastLineAt.put(fr, line))) {
            // After the snapshot, so a comparison on this line sees the values
            // the debugger is showing for it.
            sample.put("seq", seq);
            addEvent("line", "observed", mapOf("lane", 0, "fr", fr, "loc", stopLoc));
        }
    }

    private void beginSample(int fr, Location loc) {
        arrayReads = 0;
        curFr = fr;
        stopLoc = locOf(loc);
        // JDI shows a store only at a later stop. The line this frame was last
        // on is what ran; a frame's first stop has no earlier line.
        Integer ran = lastLineAt.get(fr);
        curLoc = ran == null ? stopLoc : mapOf("f", 1, "l", ran);
        sample = mapOf("fr", fr, "loc", stopLoc);
    }

    private void snapshotFrame(ThreadReference thread, Location loc, int fr) {
        snapshotFrame(thread, loc, fr, null);
    }

    /**
     * One look at the frame. With a gate, what the last line cannot have changed is not read again;
     * the objects that a full look would have seen are still marked as seen at this sample.
     */
    private void snapshotFrame(ThreadReference thread, Location loc, int fr, Gate gate) {
        beginSample(fr, loc);
        FrameState state = gate == null ? null : gate.frame();
        boolean full = gate == null || !gate.heapClean();
        if (state != null) {
            if (full) state.seen = new HashSet<>();
            seeing = state.seen;
        }
        // A look that skips what cannot have changed reads little, so nothing is fetched ahead of it.
        if (full) ahead.begin(ReadAhead.FRAME);
        try {
            snapshotStatics(loc.declaringType(), fr, curLoc, full);
            snapshotLocals(thread, 0, fr, curLoc, gate);
            drainObjects();
        } finally {
            ahead.end();
        }
        seeing = null;
        if (state != null) {
            if (!full) for (Integer oid : state.seen) lastSample.put(oid, sample);
            if (arrayReads > MAX_ARRAY_READS) state.ungated = true;
        }
    }

    /**
     * What this stop may skip, or null to read everything. The heap is unchanged only when the stop
     * follows the previous one in the same frame and that line has no store to an array, a field or
     * a call. A local is unchanged unless the frame's last line stored to its slot.
     */
    private Gate gateFor(Location loc, int fr, int line) {
        Method method = loc.method();
        FrameState state = frameStates.computeIfAbsent(fr, k -> new FrameState());
        MethodFacts facts = gating && !state.ungated && method != null && line > 0 ? factsOf(method) : null;
        Gate gate = null;
        if (facts != null) {
            BitSet stored = state.method != null && state.method.equals(method) && facts.knows(state.line) ? facts.storesOn(state.line) : null;
            boolean follows = lastStopFr == fr && method.equals(lastStopMethod) && facts.knows(lastStopLine);
            gate = new Gate(state, facts, stored, follows && state.looks >= 2 && !facts.writesHeap(lastStopLine), (int) loc.codeIndex());
        } else {
            state.values.clear();
        }
        state.method = facts != null ? method : null;
        state.line = line;
        lastStopFr = fr;
        lastStopMethod = method;
        lastStopLine = line;
        return gate;
    }

    private List<String> userStack(ThreadReference thread) {
        List<String> names = new ArrayList<>();
        for (Location loc : userLocations(thread)) names.add(frameName(loc.method()));
        return names;
    }

    /** Where each of the program's own calls is, innermost first. Library frames between them are left out. */
    private List<Location> userLocations(ThreadReference thread) {
        List<Location> at = new ArrayList<>();
        try {
            for (StackFrame frame : thread.frames()) {
                Location loc = frame.location();
                if (loc != null && isUserLocation(loc) && loc.method() != null) at.add(loc);
            }
        } catch (Exception e) { unrecorded("the call stack"); }
        return at;
    }

    private void syncFrames(ThreadReference thread, List<String> names) {
        // stacks are top-first; compare from the root.
        List<String> newRoot = reverse(names);
        int common = 0;
        while (common < framesOpen.size() && common < newRoot.size() && framesOpen.get(common).name().equals(newRoot.get(common))) {
            common++;
        }
        // Normal returns were closed by their exit event; these were unwound.
        for (int i = framesOpen.size() - 1; i >= common; i--) {
            emitUnwind(framesOpen.remove(i).fr());
        }
        // Only a new frame needs a location, and reading the stack is a round trip.
        List<Location> at = common < newRoot.size() ? reverse(userLocations(thread)) : List.of();
        for (int i = common; i < newRoot.size(); i++) {
            String name = newRoot.get(i);
            // A call in the middle of a line (a one-line loop): the caller's
            // locals must be current before the callee starts.
            if (i > 0 && i == newRoot.size() - 1 && !framesOpen.isEmpty()) snapshotCaller(thread);
            int fr = nextFr++;
            framesOpen.add(new OpenFrame(name, fr));
            // This call's own location: the innermost frame may be another call, or a library method.
            Location own = i < at.size() ? at.get(i) : null;
            beginSample(fr, own);
            if (own == null) unrecorded("the entry location of " + name);
            List<Object> args = new ArrayList<>();
            try {
                if (!thread.frames().isEmpty()) {
                    StackFrame top = thread.frame(0);
                    if (top.location() != null && name.equals(frameName(top.location().method()))) {
                        args = encodeArgs(top);
                    }
                }
            } catch (Exception e) { unrecorded("the arguments of " + name); }
            int line = own == null || own.lineNumber() < 1 ? 1 : own.lineNumber();
            Map<String, Object> fn = new LinkedHashMap<>();
            fn.put("name", name);
            fn.put("qualname", name);
            if (name.startsWith("lambda$")) fn.put("implicit", true);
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
    }

    private List<Object> encodeArgs(StackFrame frame) {
        List<Object> out = new ArrayList<>();
        try {
            List<LocalVariable> vars = new ArrayList<>();
            List<Value> values = new ArrayList<>();
            for (LocalVariable lv : frame.visibleVariables()) {
                if (lv.isArgument()) vars.add(lv);
            }
            Map<LocalVariable, Value> got = frame.getValues(vars);
            for (LocalVariable lv : vars) values.add(got.get(lv));
            for (int i = 0; i < vars.size(); i++) {
                out.add(mapOf("name", vars.get(i).name(), "v", encValue(decodeValue(values.get(i)))));
            }
        } catch (Exception e) { unrecorded("a call's arguments"); }
        return out;
    }

    private void snapshotCaller(ThreadReference thread) {
        try {
            int seen = 0;
            List<StackFrame> frames = thread.frames();
            for (int index = 0; index < frames.size(); index++) {
                Location at = frames.get(index).location();
                if (at == null || !isUserLocation(at) || at.method() == null) continue;
                if (seen++ == 0) continue;
                beginSample(framesOpen.get(framesOpen.size() - 1).fr(), at);
                ahead.begin(ReadAhead.CALLER);
                try {
                    snapshotLocals(thread, index, curFr, curLoc);
                    drainObjects();
                } finally {
                    ahead.end();
                }
                return;
            }
        } catch (Exception e) { unrecorded("a caller's locals"); }
    }

    private void snapshotLocals(ThreadReference thread, int index, int fr, Map<String, Object> loc) {
        snapshotLocals(thread, index, fr, loc, null);
    }

    @SuppressWarnings("unchecked")
    private void snapshotLocals(ThreadReference thread, int index, int fr, Map<String, Object> loc, Gate gate) {
        if (gate == null) {
            // A look outside the gate records what the frame shows now, so what the gate cached is stale.
            FrameState known = frameStates.get(fr);
            if (known != null) { known.values.clear(); known.method = null; known.scope = null; }
        }
        try {
            // A stop that follows a line which wrote nothing, which stores to no slot and which leaves
            // no variable's scope has nothing to read.
            if (gate != null && gate.heapClean() && !gate.wantsAny()) return;
            // With a gate the stack depth is already known to hold a frame, and asking costs a round trip.
            if (gate == null && thread.frameCount() <= index) return;
            StackFrame frame = thread.frame(index);
            List<LocalVariable> vars;
            try { vars = frame.visibleVariables(); } catch (AbsentInformationException e) { return; }
            boolean all = gate == null || !gate.heapClean();
            FrameState state = gate == null ? null : gate.frame();
            if (all) {
                ObjectReference self = frame.thisObject();
                if (self != null && isUserObject(self)) recordValue(fr, "this", "local", self, loc);
            }
            // Reading a field invalidates the stack frame, so take the values first.
            List<LocalVariable> wanted = new ArrayList<>();
            for (LocalVariable lv : vars) if (gate == null || gate.mustRead(lv)) wanted.add(lv);
            Map<LocalVariable, Value> got = Map.of();
            // One request for all of them: each getValue is a round trip to the debuggee.
            if (!wanted.isEmpty()) got = thread.frame(index).getValues(wanted);
            Set<LocalVariable> fresh = new HashSet<>(wanted);
            if (state != null) {
                for (LocalVariable lv : wanted) state.values.put(lv.name(), got.get(lv));
                state.scope = gate.facts().scopeAt(gate.codeIndex());
            }
            Map<String, LocalVariable> visible = new LinkedHashMap<>();
            for (LocalVariable lv : vars) visible.put(lv.name(), lv);
            Map<String, LocalVariable> previous = visibleLocals.put(fr, visible);
            if (previous != null) for (String name : previous.keySet()) {
                if (previous.get(name).equals(visible.get(name))) continue;
                if (forgetLocal(fr, name)) addEvent("var.del", "observed", mapOf(
                    "lane", 0, "fr", fr, "scope", "local", "name", name, "loc", loc));
            }
            for (LocalVariable lv : vars) {
                boolean read = fresh.contains(lv);
                if (!all && !read) continue;
                try { recordValue(fr, lv.name(), "local", read ? got.get(lv) : state.values.get(lv.name()), loc); }
                catch (Exception e) { unrecorded("the local " + lv.name()); }
            }
            // A frame's first stop is at its entry, before the method has run a bytecode. What the
            // debugger shows there is not always the frame's own, so the next stop reads it all again.
            if (state != null && state.looks++ == 0) state.values.clear();
        } catch (Exception e) {
            unrecorded("a frame's locals");
            // A snapshot that failed part way leaves nothing to trust for the next stop.
            if (gate != null) { gate.frame().values.clear(); gate.frame().method = null; gate.frame().scope = null; }
            lastStopFr = -1;
        }
    }

    private void snapshotStatics(ReferenceType type, int fr, Map<String, Object> loc) {
        snapshotStatics(type, fr, loc, true);
    }

    private void snapshotStatics(ReferenceType type, int fr, Map<String, Object> loc, boolean read) {
        if (!read) return;
        try {
            List<Field> fields = staticFields.get(type);
            if (fields == null) {
                fields = new ArrayList<>();
                for (Field f : type.fields()) if (f.isStatic() && !f.isSynthetic()) fields.add(f);
                staticFields.put(type, fields);
            }
            if (fields.isEmpty()) return;
            Map<Field, Value> batch = null;
            try { batch = type.getValues(fields); } catch (Exception e) { batch = null; }
            for (Field f : fields) {
                try { recordValue(fr, f.name(), "global", batch != null ? batch.get(f) : type.getValue(f), loc); }
                catch (Exception e) { unrecorded("the field " + f.name()); }
            }
        } catch (Exception e) { unrecorded("the static fields"); }
    }

    private void recordValue(int fr, String name, String scope, Value val, Map<String, Object> loc) {
        int owner = "global".equals(scope) ? 0 : fr;
        String refKey = "ref:" + owner + ":" + name;
        String varKey = "var:" + owner + ":" + name;
        Object decoded = decodeValue(val);
        if (decoded instanceof Ref ref) {
            objects.remove(varKey);
            if (!ref.equals(objects.get(refKey))) {
                objects.put(refKey, ref);
                bindVar(fr, name, scope, loc, ref);
            }
        } else if (val == null) {
            objects.remove(refKey);
            if (objects.put(varKey, NULL_VALUE) != NULL_VALUE) bindVar(fr, name, scope, loc, null);
        } else if (decoded instanceof Handle) {
            objects.remove(refKey);
            objects.remove(varKey);
            if (!handlesSkipped) {
                handlesSkipped = true;
                addEvent("diag", "observed", mapOf("level", "info", "code", "capture_scope",
                    "message", "Lambdas, iterators, streams, exceptions and I/O objects are not recorded as variables",
                    "component", "adapter", "data", mapOf("category", "note")));
            }
        } else if (decoded != null) {
            objects.remove(refKey);
            if (!decoded.equals(objects.get(varKey))) {
                objects.put(varKey, decoded);
                bindVar(fr, name, scope, loc, decoded);
            }
        }
    }

    private void bindVar(int fr, String name, String scope, Map<String, Object> loc, Object value) {
        Map<String, Object> bind = new LinkedHashMap<>();
        bind.put("lane", 0);
        bind.put("fr", fr);
        bind.put("loc", loc);
        bind.put("scope", scope);
        bind.put("name", name);
        bind.put("v", encValue(value));
        addEvent("var.set", "observed", bind);
    }

    private boolean isUserObject(ObjectReference obj) {
        ReferenceType type = obj.referenceType();
        if (!(type instanceof ClassType cls) || cls.isEnum()) return false;
        String name = type.name();
        return !isJdk(name) && !name.contains("$$");
    }

    /** A StringTokenizer is its text, delimiters and position: recorded as those, like an object of the program. */
    private boolean isTokenizer(ObjectReference obj) {
        return obj.referenceType().name().equals("java.util.StringTokenizer");
    }

    private static final List<String> TOKENIZER_STATE = List.of("str", "delimiters", "currentPosition", "retDelims");

    /** The object's id. A new object is announced before anything refers to it. */
    private Ref refTo(ObjectReference obj) {
        long uid = obj.uniqueID();
        UserObject known = userObjects.get(uid);
        String name = obj.referenceType().name();
        name = name.substring(Math.max(name.lastIndexOf('.'), name.lastIndexOf('$')) + 1);
        if (known == null) {
            if (userObjects.size() >= MAX_OBJECTS) {
                // Past the cap the object is opaque, never "null".
                capObjects();
                return new Ref(0, name);
            }
            known = new UserObject();
            userObjects.put(uid, known);
            addEvent("obj.new", "reconstructed", mapOf("lane", 0, "fr", curFr, "loc", curLoc, "oid", known.oid, "gen", 1,
                "type", mapOf("name", name, "kind", "object"),
                "snap", mapOf("kind", "object", "attrs", Map.of(), "len", 0)));
        }
        if (!walked.contains(uid)) pendingObjects.put(uid, obj);
        return new Ref(known.oid, name);
    }

    /** Report changed fields of every user object reached at this stop. Breadth first, so cycles end. */
    private void drainObjects() {
        while (!pendingObjects.isEmpty()) {
            Long uid = pendingObjects.keySet().iterator().next();
            ObjectReference obj = pendingObjects.remove(uid);
            if (!walked.add(uid)) continue;
            UserObject state = userObjects.get(uid);
            try {
                ReferenceType type = obj.referenceType();
                List<Field> fields = objectFields.get(type);
                if (fields == null) {
                    fields = new ArrayList<>();
                    if (isTokenizer(obj)) {
                        for (String wanted : TOKENIZER_STATE) {
                            Field f = type.fieldByName(wanted);
                            if (f != null) fields.add(f);
                            else unrecorded("the " + wanted + " of a StringTokenizer");
                        }
                    } else {
                        for (Field f : type.allFields()) {
                            if (f.isStatic() || f.isSynthetic() || isJdk(f.declaringType().name())) continue;
                            fields.add(f);
                        }
                    }
                    objectFields.put(type, fields);
                }
                Map<Field, Value> batch = null;
                if (!fields.isEmpty()) {
                    try { batch = ahead.fields(obj, fields); } catch (Exception e) { batch = null; }
                }
                for (Field f : fields) {
                    Object now = encValue(decodeValue(batch != null ? batch.get(f) : ahead.field(obj, f)));
                    Object old = state.attrs.get(f.name());
                    if (now.equals(old)) continue;
                    state.attrs.put(f.name(), now);
                    Map<String, Object> mut = new LinkedHashMap<>();
                    mut.put("lane", 0);
                    mut.put("fr", curFr);
                    mut.put("loc", curLoc);
                    mut.put("oid", state.oid);
                    mut.put("op", "attr.set");
                    mut.put("path", List.of(mapOf("t", "str", "v", f.name())));
                    mut.put("v", now);
                    if (old != null) mut.put("old", old);
                    addEvent("obj.mut", "reconstructed", mut);
                }
                lastSample.put(state.oid, sample);
                if (seeing != null) seeing.add(state.oid);
            } catch (Exception e) { unrecorded("the fields of a user object"); }
        }
    }

    /** A JDK collection read from its fields. Method calls are not used. */
    private static final class Observed {
        final String kind;
        final List<Object> items;
        final List<List<Object>> entries;
        int total;
        Observed(String kind, List<Object> items, List<List<Object>> entries) {
            this.kind = kind;
            this.items = items;
            this.entries = entries;
        }
    }

    private Observed observeObject(Value val) {
        if (!(val instanceof ObjectReference obj)) return null;
        long uid;
        try { uid = obj.uniqueID(); } catch (Exception e) { return null; }
        if (!expanding.add(uid)) { gating = false; return null; }
        try {
            String type = obj.referenceType().name();
            if (type.equals("java.util.Arrays$ArrayList") && ahead.field(obj, field(obj, "a")) instanceof ArrayReference a) {
                Observed view = new Observed("list", arrayItems(a), null);
                view.total = a.length();
                return view;
            }
            if (type.equals("java.util.BitSet") && ahead.field(obj, field(obj, "words")) instanceof ArrayReference words) {
                // The indices of the set bits, as for any other set.
                List<Object> bits = new ArrayList<>();
                int total = 0;
                int used = ((IntegerValue) ahead.field(obj, field(obj, "wordsInUse"))).intValue();
                List<Value> raw = used == 0 ? List.of() : ahead.elements(words, 0, used);
                for (int w = 0; w < raw.size(); w++) {
                    for (long rest = ((com.sun.jdi.LongValue) raw.get(w)).longValue(); rest != 0; rest &= rest - 1) {
                        if (total++ < MAX_ITEMS) bits.add(w * 64 + Long.numberOfTrailingZeros(rest));
                    }
                }
                noteSize(total);
                Observed view = new Observed("list", bits, null);
                view.total = total;
                return view;
            }
            if (OPTIONAL_TYPE.matcher(type).matches()) {
                // Its value or nothing, shown as a list of at most one element.
                Value held = ahead.field(obj, field(obj, "value"));
                Field present = field(obj, "isPresent");
                boolean empty = present == null ? held == null
                    : !((com.sun.jdi.BooleanValue) ahead.field(obj, present)).booleanValue();
                return new Observed("list", empty ? List.of() : Arrays.asList(decodeValue(held)), null);
            }
            Field map = field(obj, "map");
            if (map != null && jdkField(map) && field(obj, "elementData") == null && field(obj, "table") == null) {
                Value inner = ahead.field(obj, map);
                Observed nested = observeObject(inner);
                if (nested != null && "dict".equals(nested.kind)) {
                    List<Object> keys = new ArrayList<>();
                    for (List<Object> pair : nested.entries) keys.add(pair.get(0));
                    return new Observed("list", keys, null);
                }
            }
            Field backing = field(obj, "m");
            if (backing != null && jdkField(backing) && "java.util.TreeSet".equals(backing.declaringType().name())) {
                Value inner = ahead.field(obj, backing);
                Observed nested = observeObject(inner);
                if (nested != null && "dict".equals(nested.kind)) {
                    List<Object> keys = new ArrayList<>();
                    for (List<Object> pair : nested.entries) keys.add(pair.get(0));
                    return new Observed("list", keys, null);
                }
            }
            Field elementData = field(obj, "elementData");
            Field size = field(obj, "size");
            Field elementCount = field(obj, "elementCount");
            Field count = elementCount != null ? elementCount : size;
            if (elementData != null && jdkField(elementData) && count != null) {
                List<Value> got = fieldValues(obj, elementData, count);
                Value data = got.get(0);
                Integer n = intOf(got.get(1));
                if (data instanceof ArrayReference arr && n != null) return new Observed("list", arrayPrefix(arr, n), null);
            }
            Field queue = field(obj, "queue");
            if (queue != null && jdkField(queue) && size != null) {
                List<Value> got = fieldValues(obj, queue, size);
                Value data = got.get(0);
                Integer n = intOf(got.get(1));
                if (data instanceof ArrayReference arr && n != null) return new Observed("list", arrayPrefix(arr, n), null);
            }
            Field elements = field(obj, "elements");
            Field head = field(obj, "head");
            Field tail = field(obj, "tail");
            if (elements != null && jdkField(elements) && head != null && tail != null) {
                List<Value> got = fieldValues(obj, elements, head, tail);
                Value data = got.get(0);
                Integer h = intOf(got.get(1));
                Integer t = intOf(got.get(2));
                if (data instanceof ArrayReference arr && h != null && t != null) {
                    List<Object> items = new ArrayList<>();
                    int cap = arr.length();
                    if (cap > 0 && h >= 0 && t >= 0) {
                        // The ring is read in one trip when it is small; a large one is read slot by slot.
                        List<Value> ring = cap <= 4096 ? ahead.elements(arr, 0, cap) : null;
                        for (int i = h, guard = 0; i != t && items.size() < MAX_ITEMS && guard < cap; i = (i + 1) % cap, guard++) {
                            items.add(decodeValue(ring != null ? ring.get(i) : ahead.elements(arr, i, 1).get(0)));
                        }
                        noteSize((t - h + cap) % cap);
                    }
                    return new Observed("list", items, null);
                }
            }
            Field first = field(obj, "first");
            if (first != null && jdkField(first) && size != null) {
                Value node = ahead.field(obj, first);
                if (node == null || node instanceof ObjectReference) {
                    List<Object> items = new ArrayList<>();
                    ObjectReference cur = node instanceof ObjectReference o ? o : null;
                    for (int guard = 0; cur != null && items.size() < MAX_ITEMS && guard < 4096; guard++) {
                        Field item = field(cur, "item");
                        Field next = field(cur, "next");
                        if (item == null || next == null) return null;
                        List<Value> got = fieldValues(cur, item, next);
                        items.add(decodeValue(got.get(0)));
                        Value nxt = got.get(1);
                        cur = nxt instanceof ObjectReference o ? o : null;
                    }
                    if (cur != null) noteSize(MAX_ITEMS + 1);
                    return new Observed("list", items, null);
                }
            }
            Field table = field(obj, "table");
            if (table != null && jdkField(table) && size != null) {
                List<Value> got = fieldValues(obj, size, table);
                Integer n = intOf(got.get(0));
                Value data = got.get(1);
                if (n == null) return null;
                noteSize(n);
                List<List<Object>> entries = new ArrayList<>();
                if (n > 0 && data instanceof ArrayReference arr) {
                    int slots = arr.length();
                    // Buckets are read a block at a time, not one round trip each.
                    List<Value> block = List.of();
                    int blockAt = 0;
                    for (int i = 0; i < slots && entries.size() < MAX_ITEMS; i++) {
                        if (i - blockAt >= block.size()) {
                            blockAt = i;
                            block = ahead.elements(arr, i, Math.min(BUCKET_BLOCK, slots - i));
                        }
                        Value bucket = block.get(i - blockAt);
                        ObjectReference node = bucket instanceof ObjectReference o ? o : null;
                        for (int guard = 0; node != null && entries.size() < MAX_ITEMS && guard < 4096; guard++) {
                            Field key = field(node, "key");
                            Field value = field(node, "value");
                            Field next = field(node, "next");
                            if (key == null || value == null || next == null) break;
                            List<Value> kv = fieldValues(node, key, value, next);
                            List<Object> pair = new ArrayList<>();
                            pair.add(decodeValue(kv.get(0)));
                            pair.add(decodeValue(kv.get(1)));
                            entries.add(pair);
                            Value nxt = kv.get(2);
                            node = nxt instanceof ObjectReference o ? o : null;
                        }
                    }
                }
                return new Observed("dict", null, entries);
            }
            Field root = field(obj, "root");
            if (root != null && jdkField(root) && "java.util.TreeMap".equals(root.declaringType().name()) && size != null) {
                List<Value> got = fieldValues(obj, size, root);
                Integer n = intOf(got.get(0));
                if (n == null) return null;
                noteSize(n);
                List<List<Object>> entries = new ArrayList<>();
                if (n == 0) return new Observed("dict", null, entries);
                Value node = got.get(1);
                if (!(node instanceof ObjectReference tree)) return null;
                inorder(tree, entries, new int[] {0});
                return new Observed("dict", null, entries);
            }
        } catch (Exception ignored) {
        } finally {
            expanding.remove(uid);
        }
        return null;
    }

    /** In-order entries of a TreeMap node. Left and right are field reads. */
    private void inorder(ObjectReference node, List<List<Object>> entries, int[] seen) {
        if (node == null || entries.size() >= MAX_ITEMS || seen[0] >= 4096) return;
        seen[0]++;
        Field leftF = field(node, "left");
        Field rightF = field(node, "right");
        Field keyF = field(node, "key");
        Field valueF = field(node, "value");
        if (leftF == null || rightF == null || keyF == null || valueF == null) return;
        try {
            List<Value> got = fieldValues(node, leftF, rightF, keyF, valueF);
            Value left = got.get(0);
            if (left instanceof ObjectReference o) inorder(o, entries, seen);
            if (entries.size() < MAX_ITEMS) {
                List<Object> pair = new ArrayList<>();
                pair.add(decodeValue(got.get(2)));
                pair.add(decodeValue(got.get(3)));
                entries.add(pair);
            }
            Value right = got.get(1);
            if (right instanceof ObjectReference o) inorder(o, entries, seen);
        } catch (Exception e) { unrecorded("the entries of a TreeMap"); }
    }

    /** The id of an array or JDK collection. Announced when new, compared again once per stop. */
    private Ref refContainer(ObjectReference obj, Observed observed) {
        long uid = obj.uniqueID();
        String type = obj.referenceType().name();
        Map<String, Object> rec = identities.get(uid);
        if (rec == null) {
            if (identities.size() >= MAX_OBJECTS) {
                capObjects();
                return new Ref(0, type);
            }
            rec = new HashMap<>();
            rec.put("oid", nextOid++);
            identities.put(uid, rec);
        }
        int oid = (Integer) rec.get("oid");
        boolean dict = "dict".equals(observed.kind);
        Map<String, Object> snap = dict ? dictSnap(observed.entries) : snapOf(observed.items);
        if (observed.total > MAX_ITEMS && !dict) snap.put("len", observed.total);
        Object sig = dict ? snap.get("entries") : snap.get("items");
        Object old = rec.put("sig", sig);
        if (old == null) {
            addEvent("obj.new", "reconstructed", mapOf("lane", 0, "fr", curFr, "loc", curLoc, "oid", oid, "gen", 1,
                "type", mapOf("name", type, "kind", observed.kind), "snap", snap));
        } else if (!old.equals(sig)) {
            List<?> before = (List<?>) old;
            List<?> after = (List<?>) sig;
            if (("java.util.ArrayList".equals(type) || "java.util.LinkedList".equals(type))
                    && after.size() == before.size() + 1 && after.subList(0, before.size()).equals(before)) {
                addEvent("obj.mut", "reconstructed", mapOf("lane", 0, "fr", curFr, "loc", curLoc, "oid", oid,
                    "op", "append", "path", List.of(before.size()), "v", after.get(before.size())));
            } else if (!dict && before.size() == after.size()) {
                // Same length: one write per changed slot.
                for (int i = 0; i < after.size(); i++) {
                    if (after.get(i).equals(before.get(i))) continue;
                    addEvent("obj.mut", "reconstructed", mapOf("lane", 0, "fr", curFr, "loc", curLoc, "oid", oid,
                        "op", "set", "path", List.of(i), "v", after.get(i), "old", before.get(i)));
                }
            } else {
                addEvent("obj.mut", "reconstructed", mapOf("lane", 0, "fr", curFr, "loc", curLoc, "oid", oid,
                    "op", "replace", "snap", snap));
            }
        }
        lastSample.put(oid, sample);
        if (seeing != null) seeing.add(oid);
        return new Ref(oid, type);
    }

    private void capObjects() {
        if (!objectsCapped) addEvent("gap", "observed", mapOf("lane", 0, "reason", "unsupported", "scope", "values",
            "detail", "more than " + MAX_OBJECTS + " objects; later ones are not expanded"));
        objectsCapped = true;
        incomplete = true;
    }

    private void noteSize(int size) {
        if (size <= MAX_ITEMS || itemsCapped) return;
        addEvent("gap", "observed", mapOf("lane", 0, "reason", "unsupported", "scope", "values",
            "detail", "only the first " + MAX_ITEMS + " elements of larger containers are recorded"));
        itemsCapped = true;
        incomplete = true;
    }

    private Map<String, Object> dictSnap(List<List<Object>> entries) {
        List<Object> enc = new ArrayList<>();
        if (entries != null) {
            for (List<Object> pair : entries) {
                List<Object> row = new ArrayList<>();
                row.add(encValue(pair.get(0)));
                row.add(encValue(pair.get(1)));
                enc.add(row);
            }
        }
        Map<String, Object> snap = new LinkedHashMap<>();
        snap.put("kind", "dict");
        snap.put("entries", enc);
        snap.put("len", enc.size());
        return snap;
    }

    private List<Object> arrayPrefix(ArrayReference arr, int n) {
        noteSize(n);
        List<Object> items = new ArrayList<>();
        if (n < 0 || n > 1_000_000) return items;
        int count = Math.min(n, Math.min(arr.length(), MAX_ITEMS));
        try {
            for (Value v : ahead.elements(arr, 0, count)) items.add(decodeValue(v));
        } catch (Exception e) { unrecorded("the elements of a " + arr.referenceType().name()); }
        return items;
    }

    private static double traceBudget() {
        try {
            double seconds = Double.parseDouble(System.getenv().getOrDefault("ALGOVERSE_TRACE_BUDGET_S", "120"));
            // NaN and infinity would switch the limit off without saying so.
            return Double.isFinite(seconds) && seconds > 0 ? seconds : 120;
        } catch (NumberFormatException e) { return 120; }
    }

    private boolean langField(Field f) {
        try { return f.declaringType().name().startsWith("java.lang."); }
        catch (Exception e) { return false; }
    }

    private boolean jdkField(Field f) {
        try { return f.declaringType().name().startsWith("java.util."); }
        catch (Exception e) { return false; }
    }

    /** The first field of that name among the type's own and inherited ones. Looked up once per type. */
    private Field field(ObjectReference obj, String name) {
        try { return fieldIndex(obj.referenceType()).get(name); }
        catch (Exception ignored) { return null; }
    }

    private Map<String, Field> fieldIndex(ReferenceType type) {
        Map<String, Field> index = fieldIndexes.get(type);
        if (index == null) {
            index = new HashMap<>();
            for (Field f : type.allFields()) index.putIfAbsent(f.name(), f);
            fieldIndexes.put(type, index);
        }
        return index;
    }

    /** Several fields in one round trip. Same values as reading each, in the order given. */
    private List<Value> fieldValues(ObjectReference obj, Field... fields) {
        Map<Field, Value> got = ahead.fields(obj, Arrays.asList(fields));
        List<Value> out = new ArrayList<>(fields.length);
        for (Field f : fields) out.add(got.get(f));
        return out;
    }

    private Integer intOf(Value val) {
        if (val instanceof IntegerValue iv) return iv.intValue();
        if (val instanceof com.sun.jdi.ShortValue s) return (int) s.shortValue();
        if (val instanceof com.sun.jdi.ByteValue b) return (int) b.byteValue();
        return null;
    }

    private List<Object> arrayItems(ArrayReference arr) {
        List<Object> items = new ArrayList<>();
        try {
            int len = arr.length();
            noteSize(len);
            List<Value> values = ahead.elements(arr, 0, Math.min(len, MAX_ITEMS));
            for (Value v : values) items.add(decodeValue(v));
        } catch (Exception e) { unrecorded("the elements of a " + arr.referenceType().name()); }
        return items;
    }

    /**
     * The program's values, as read at the present stop. A debugger round trip costs far more than
     * the read it carries, so a look first asks, all at once, for everything its last look of the same
     * kind read: reads in flight together cost much less than one after another. The walk is the same
     * walk and takes each value from here, or reads it itself. A value is served only at the stop it
     * was read at: the tracer never runs code in the program, so nothing changes until it resumes.
     */
    private static final class ReadAhead {
        /** The looks that are predicted separately, because they reach different objects. */
        static final int FRAME = 0, CALLER = 1;

        private record What(ObjectReference from, Object field, int start, int count) {
            @SuppressWarnings("unchecked")
            Object fetch() {
                if (from instanceof ArrayReference array && field == null) return array.getValues(start, count);
                if (field instanceof Field one) return from.getValue(one);
                return from.getValues((List<Field>) field);
            }
        }

        private static final Object FAILED = new Object();
        private final ExecutorService readers;
        private final Map<What, Object> ready = new HashMap<>();
        private final Map<Integer, Set<What>> last = new HashMap<>();
        private Set<What> now;
        private int kind;

        ReadAhead(boolean on) {
            int threads = Math.max(2, Math.min(8, Runtime.getRuntime().availableProcessors()));
            readers = !on ? null : Executors.newFixedThreadPool(threads, work -> {
                Thread reader = new Thread(work, "algoverse-java-read");
                reader.setDaemon(true);
                return reader;
            });
        }

        /** The program is about to be looked at again: what was read before is out of date. */
        void stop() {
            ready.clear();
        }

        void begin(int look) {
            kind = look;
            now = new LinkedHashSet<>();
            if (readers == null) return;
            List<What> wanted = new ArrayList<>();
            for (What what : last.getOrDefault(look, Set.of())) if (!ready.containsKey(what)) wanted.add(what);
            if (wanted.size() < 2) return;
            List<Callable<Object>> work = new ArrayList<>(wanted.size());
            for (What what : wanted) {
                work.add(() -> {
                    // An object that is gone, or a read that fails, is left for the walk to meet and report.
                    try { return what.fetch(); } catch (RuntimeException e) { return FAILED; }
                });
            }
            try {
                List<Future<Object>> done = readers.invokeAll(work);
                for (int i = 0; i < done.size(); i++) {
                    Object value = done.get(i).get();
                    if (value != FAILED) ready.put(wanted.get(i), value);
                }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            } catch (java.util.concurrent.ExecutionException e) {
                // Only an Error gets here; the walk reads for itself and meets it again.
            }
        }

        void end() {
            if (now != null) last.put(kind, now);
            now = null;
        }

        private Object take(What what) {
            if (readers == null) return what.fetch();
            if (now != null) now.add(what);
            if (ready.containsKey(what)) return ready.get(what);
            Object value = what.fetch();
            ready.put(what, value);
            return value;
        }

        Value field(ObjectReference from, Field field) {
            return (Value) take(new What(from, field, 0, 0));
        }

        @SuppressWarnings("unchecked")
        Map<Field, Value> fields(ObjectReference from, List<Field> fields) {
            return (Map<Field, Value>) take(new What(from, fields, 0, 0));
        }

        @SuppressWarnings("unchecked")
        List<Value> elements(ArrayReference array, int start, int count) {
            return (List<Value>) take(new What(array, null, start, count));
        }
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
        if (val == null || val instanceof com.sun.jdi.VoidValue) return null;
        if (val instanceof IntegerValue iv) return iv.intValue();
        if (val instanceof PrimitiveValue pv) {
            try {
                if (val instanceof com.sun.jdi.BooleanValue b) return b.booleanValue();
                if (val instanceof com.sun.jdi.ByteValue b) return (int) b.byteValue();
                if (val instanceof com.sun.jdi.ShortValue s) return (int) s.shortValue();
                if (val instanceof com.sun.jdi.CharValue c) return String.valueOf(c.charValue());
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
        if (val instanceof ArrayReference arr) {
            long uid = arr.uniqueID();
            // An array that contains itself is not expanded again.
            if (!expanding.add(uid)) { gating = false; return new Ref(0, arr.referenceType().name()); }
            if (++arrayReads > MAX_ARRAY_READS) {
                expanding.remove(uid);
                unrecorded("arrays after the first " + MAX_ARRAY_READS + " read at one stop (the rows of a large nested array)");
                return new Ref(0, arr.referenceType().name());
            }
            try {
                Observed observed = new Observed("list", arrayItems(arr), null);
                observed.total = arr.length();
                return refContainer(arr, observed);
            } finally {
                expanding.remove(uid);
            }
        }
        Observed collection = observeObject(val);
        if (collection != null && val instanceof ObjectReference obj) return refContainer(obj, collection);
        Object boxed = unbox(val);
        if (boxed != null) return boxed;
        if (!(val instanceof ObjectReference user)) return unread(val.type().name());
        if (isUserObject(user) || isTokenizer(user)) return refTo(user);
        ReferenceType type = user.referenceType();
        String name = type.name();
        // A bare Object has no state, so its opaque reference leaves nothing out.
        if (name.equals("java.lang.Object")) return new Ref(0, name);
        if (type instanceof ClassType cls) {
            Set<String> kinds = new HashSet<>();
            for (InterfaceType i : cls.allInterfaces()) kinds.add(i.name());
            String text = isEnum(cls) ? textField(user, "java.lang.Enum", "name") : builtText(user, cls);
            if (text != null) return text;
            if (kinds.contains("java.util.Map$Entry")) {
                Field k = field(user, "key");
                Field v = field(user, "value");
                if (k != null && v != null) {
                    List<Value> kv = fieldValues(user, k, v);
                    return refContainer(user, new Observed("tuple",
                        Arrays.asList(decodeValue(kv.get(0)), decodeValue(kv.get(1))), null));
                }
            }
            if (name.contains("$$") || kinds.contains("java.util.Iterator") || isMachinery(cls)) return new Handle(name);
        }
        return unread(name);
    }

    private Ref unread(String type) {
        unrecorded("a value of type " + type);
        return new Ref(0, type);
    }

    /** Report once that something could not be read, so the trace is not called complete. */
    private void unrecorded(String what) {
        if (!unreadTypes.add(what)) return;
        addEvent("gap", "observed", mapOf("lane", 0, "reason", "unsupported", "scope", "values",
            "detail", what + " is not recorded"));
        incomplete = true;
    }

    private boolean isEnum(ClassType cls) {
        // A constant with its own body is an instance of a subclass of the enum.
        return cls.isEnum() || cls.superclass() != null && cls.superclass().isEnum();
    }

    private boolean isMachinery(ClassType cls) {
        for (ClassType c = cls; c != null; c = c.superclass()) {
            String n = c.name();
            if (n.startsWith("java.io.") || n.startsWith("java.nio.") || n.startsWith("java.util.stream.")
                    || n.equals("java.util.Scanner") || n.equals("java.util.Random")
                    || n.equals("java.lang.Throwable") || n.equals("java.lang.Thread")) return true;
        }
        return false;
    }

    private String textField(ObjectReference obj, String owner, String name) {
        for (Field f : obj.referenceType().allFields()) {
            if (name.equals(f.name()) && owner.equals(f.declaringType().name())
                    && ahead.field(obj, f) instanceof StringReference s) return s.value();
        }
        return null;
    }

    /** The text of a StringBuilder or StringBuffer, read from its bytes. No method call. */
    private String builtText(ObjectReference obj, ClassType cls) {
        if (!cls.name().equals("java.lang.StringBuilder") && !cls.name().equals("java.lang.StringBuffer")) return null;
        Field value = field(obj, "value");
        Field coder = field(obj, "coder");
        Field count = field(obj, "count");
        if (value == null || coder == null || count == null) return null;
        int wide = ((com.sun.jdi.ByteValue) ahead.field(obj, coder)).byteValue();
        int chars = ((IntegerValue) ahead.field(obj, count)).intValue();
        ArrayReference array = (ArrayReference) ahead.field(obj, value);
        List<Value> raw = chars == 0 ? List.of() : ahead.elements(array, 0, chars << wide);
        byte[] bytes = new byte[raw.size()];
        for (int i = 0; i < bytes.length; i++) bytes[i] = ((com.sun.jdi.ByteValue) raw.get(i)).byteValue();
        return new String(bytes, wide == 0 ? java.nio.charset.StandardCharsets.ISO_8859_1
            : java.nio.ByteOrder.nativeOrder() == java.nio.ByteOrder.BIG_ENDIAN
                ? java.nio.charset.StandardCharsets.UTF_16BE : java.nio.charset.StandardCharsets.UTF_16LE);
    }

    /** Read a java.lang boxed primitive's value field. No method call. */
    private Object unbox(Value val) {
        if (!(val instanceof ObjectReference obj)) return null;
        Object[] known = boxes.get(obj.uniqueID());
        if (known != null) return known[1];
        String name;
        try { name = obj.referenceType().name(); } catch (Exception e) { return null; }
        if (!name.equals("java.lang.Integer") && !name.equals("java.lang.Long")
                && !name.equals("java.lang.Short") && !name.equals("java.lang.Byte")
                && !name.equals("java.lang.Boolean") && !name.equals("java.lang.Character")
                && !name.equals("java.lang.Float") && !name.equals("java.lang.Double")) return null;
        Field f = field(obj, "value");
        if (f == null || !langField(f)) return null;
        try {
            Object value = decodeValue(ahead.field(obj, f));
            if (value != null) boxes.put(obj.uniqueID(), new Object[] {obj, value});
            return value;
        } catch (Exception e) { return null; }
    }

    private Map<String, Object> encValue(Object v) {
        Map<String, Object> m = new LinkedHashMap<>();
        if (v == null) { m.put("t", "none"); return m; }
        if (v instanceof Ref r) {
            if (r.oid() > 0) { m.put("t", "ref"); m.put("oid", r.oid()); }
            else { m.put("t", "opaque"); m.put("type", r.type()); }
            return m;
        }
        if (v instanceof Boolean b) { m.put("t", "bool"); m.put("v", b); return m; }
        if (v instanceof Integer i) { m.put("t", "int"); m.put("v", i); return m; }
        if (v instanceof Long l) { m.put("t", "int"); m.put("v", l); return m; }
        if (v instanceof Handle h) { m.put("t", "opaque"); m.put("type", h.type()); return m; }
        if (v instanceof Number n) {
            double d = n.doubleValue();
            m.put("t", "float");
            if (Double.isNaN(d)) m.put("s", "nan");
            else if (Double.isInfinite(d)) m.put("s", d > 0 ? "inf" : "-inf");
            else m.put("v", n);
            return m;
        }
        if (v instanceof String s) {
            m.put("t", "str");
            m.put("v", s.length() > 200 ? s.substring(0, 200) : s);
            if (s.length() > 200) { m.put("len", s.length()); m.put("trunc", true); }
            return m;
        }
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
        return framesOpen.isEmpty() ? 0 : framesOpen.get(framesOpen.size() - 1).fr();
    }

    /**
     * A frame still open here returned nothing we saw: recording stopped, or the
     * program was ended under it. It is left open. Only an exception
     * that nothing caught is known to unwind it, and only while every frame was
     * still being followed.
     */
    private void closeOpenFrames() {
        if (!uncaught || capped || timedOut || failed) return;
        for (int i = framesOpen.size() - 1; i >= 0; i--) emitUnwind(framesOpen.remove(i).fr());
    }

    private void addSession() throws Exception {
        Map<String, Object> producer = new LinkedHashMap<>();
        producer.put("lang", "java");
        producer.put("runtime", "Java " + System.getProperty("java.version"));
        producer.put("adapter", "algoverse-java");
        producer.put("adapter_version", "0.2.0b2");
        producer.put("backend", "jdi");
        producer.put("capabilities", List.of("frames", "lines", "var.set", "obj.mut:reconstructed", "exceptions", "loc:statement"));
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

    /** A second thread of the program's: only the main one is recorded, and no read may be skipped. */
    private void anotherThread() {
        gating = false;
        if (anotherThreadReported) return;
        anotherThreadReported = true;
        incomplete = true;
        addEvent("gap", "observed", mapOf("lane", 0, "reason", "unsupported", "scope", "lanes",
            "detail", "code run by another thread is not recorded; only what the main thread does is shown"));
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
        if ("obj.new".equals(k) || "obj.mut".equals(k)) {
            int oid = (Integer) payload.get("oid");
            Map<String, Object> from = lastSample.get(oid);
            List<Integer> evidence = new ArrayList<>();
            Integer prior = lastState.put(oid, (Integer) ev.get("seq"));
            if (prior != null) evidence.add(prior);
            Map<String, Object> attribution = mapOf("observedAt", stopLoc, "status", "unknown", "evidence", evidence);
            if (from != null && from != sample) {
                attribution.put("status", "interval");
                attribution.put("from", from);
                if (from.get("seq") instanceof Integer line) evidence.add(line);
            }
            ev.put("x", mapOf("attribution", attribution));
        }
        events.add(toJson(ev) + "\n");
    }

    /** The class file's constant pool: enough to name the method an invoke instruction calls. */
    private static final class Pool {
        final int[] tag, first, second;
        final String[] text;
        Pool(int size) { tag = new int[size]; first = new int[size]; second = new int[size]; text = new String[size]; }

        /**
         * True for a call that cannot change anything the tracer records: a JDK method that only
         * reads, or one that changes JDK state the trace never shows. The runtime class may be a
         * user subclass, but its code then runs as traced frames and ends the run of stops.
         * A Map's get is left out: a LinkedHashMap in access order moves the entry it returns.
         */
        boolean readsOnly(int op, int index) {
            try {
                if (op == 0xba) return tag[index] == 18;
                if (tag[index] != 10 && tag[index] != 11) return false;
                String owner = text[first[first[index]]];
                String name = text[first[second[index]]];
                return READ_ONLY.test(owner, name);
            } catch (RuntimeException e) { return false; }
        }
    }

    private interface Names { boolean test(String owner, String name); }

    private static final Set<String> SEQUENCE_READS = Set.of("size", "isEmpty", "contains", "get", "indexOf", "lastIndexOf",
        "peek", "peekFirst", "peekLast", "getFirst", "getLast", "element", "first", "last", "iterator", "equals", "hashCode", "toString");
    private static final Set<String> SEQUENCES = Set.of("java/util/List", "java/util/ArrayList", "java/util/LinkedList",
        "java/util/Collection", "java/util/Set", "java/util/HashSet", "java/util/TreeSet", "java/util/LinkedHashSet",
        "java/util/Deque", "java/util/ArrayDeque", "java/util/Queue", "java/util/PriorityQueue", "java/util/Stack", "java/util/Vector");
    private static final Set<String> MAP_READS = Set.of("size", "isEmpty", "containsKey", "containsValue", "keySet", "values", "entrySet",
        "firstKey", "lastKey", "firstEntry", "lastEntry", "floorKey", "ceilingKey", "higherKey", "lowerKey", "equals", "hashCode", "toString");
    private static final Set<String> MAPS = Set.of("java/util/Map", "java/util/HashMap", "java/util/TreeMap", "java/util/LinkedHashMap", "java/util/SortedMap", "java/util/NavigableMap");
    private static final Set<String> ARRAYS_READS = Set.of("toString", "deepToString", "equals", "deepEquals", "hashCode",
        "deepHashCode", "copyOf", "copyOfRange", "asList", "binarySearch", "stream");
    private static final Set<String> BUILDER_READS = Set.of("length", "charAt", "toString", "indexOf", "lastIndexOf", "isEmpty", "substring", "compareTo");
    private static final Names READ_ONLY = (owner, name) -> switch (owner) {
        case "java/lang/Math", "java/lang/StrictMath", "java/lang/Integer", "java/lang/Long", "java/lang/Short", "java/lang/Byte",
             "java/lang/Double", "java/lang/Float", "java/lang/Boolean", "java/io/PrintStream", "java/util/Objects" -> true;
        case "java/lang/Character" -> !name.equals("toChars");
        case "java/lang/String" -> !name.equals("getChars") && !name.equals("getBytes");
        case "java/lang/Object" -> name.equals("hashCode") || name.equals("equals") || name.equals("getClass") || name.equals("toString");
        case "java/lang/StringBuilder", "java/lang/StringBuffer" -> BUILDER_READS.contains(name);
        case "java/util/Arrays" -> ARRAYS_READS.contains(name);
        case "java/util/Iterator" -> name.equals("hasNext") || name.equals("next");
        case "java/util/Map$Entry" -> name.equals("getKey") || name.equals("getValue");
        case "java/util/Scanner" -> true;
        default -> SEQUENCES.contains(owner) ? SEQUENCE_READS.contains(name)
            : MAPS.contains(owner) && (MAP_READS.contains(name) || (owner.equals("java/util/TreeMap") && (name.equals("get") || name.equals("getOrDefault"))));
    };

    /** What is known of one open frame: the values last read, and where it last stopped. */
    private static final class FrameState {
        final Map<String, Value> values = new HashMap<>();
        Method method;
        int line = -1;
        /** Looks taken at this frame through the gate. The second still reads everything, like the first. */
        int looks;
        /** Set when a look at this frame hit the cap on array reads: how the cap falls depends on order, so it is always read in full. */
        boolean ungated;
        /** The variables in scope at the last look; a change sends var.del for what left. */
        String scope;
        /** Objects a full look at this frame reaches, marked as seen at each later sample. */
        Set<Integer> seen = new HashSet<>();
    }

    /** What a stop may skip. */
    private record Gate(FrameState frame, MethodFacts facts, BitSet stored, boolean heapClean, int codeIndex) {
        /** Some variable in scope here is new to the frame or was stored to by the last line. */
        boolean wantsAny() {
            if (stored == null || !facts.scopeAt(codeIndex).equals(frame.scope)) return true;
            return facts.anyVariable(codeIndex, (name, slot) -> !frame.values.containsKey(name) || stored.get(slot));
        }

        boolean mustRead(LocalVariable lv) {
            if (stored == null || !frame.values.containsKey(lv.name())) return true;
            int slot = facts.slotOf(lv.name(), lv.signature(), codeIndex);
            return slot < 0 || stored.get(slot);
        }
    }

    /** What a method's bytecode can change, per source line. Found by reading its class file. */
    private static final class MethodFacts {
        private final Map<Integer, BitSet> stores = new HashMap<>();
        private final Set<Integer> heapWrites = new HashSet<>();
        private final List<Object[]> variables = new ArrayList<>();

        boolean knows(int line) { return stores.containsKey(line); }
        BitSet storesOn(int line) { return stores.get(line); }
        boolean writesHeap(int line) { return heapWrites.contains(line); }

        /** Which variables are in scope at a code index. */
        String scopeAt(int pc) {
            StringBuilder sb = new StringBuilder();
            for (Object[] v : variables) {
                if ((int) v[2] <= pc && pc < (int) v[2] + (int) v[3]) sb.append(v[0]).append('@').append(v[2]).append(':').append(v[4]).append(';');
            }
            return sb.toString();
        }

        boolean anyVariable(int pc, java.util.function.BiPredicate<String, Integer> test) {
            for (Object[] v : variables) {
                if ((int) v[2] <= pc && pc < (int) v[2] + (int) v[3] && test.test((String) v[0], (Integer) v[4])) return true;
            }
            return false;
        }

        int slotOf(String name, String descriptor, int pc) {
            for (Object[] v : variables) {
                if (v[0].equals(name) && v[1].equals(descriptor) && (int) v[2] <= pc && pc < (int) v[2] + (int) v[3]) return (int) v[4];
            }
            return -1;
        }

        /**
         * Every byte is read as if it began an instruction, so an operand can only add a false
         * store or write. Nothing real is missed. A wide instruction gives up: its slot is two bytes.
         */
        static MethodFacts of(byte[] code, int[][] lines, List<Object[]> variables, Pool pool) {
            MethodFacts facts = new MethodFacts();
            facts.variables.addAll(variables);
            int[][] byStart = lines.clone();
            Arrays.sort(byStart, (a, b) -> Integer.compare(a[0], b[0]));
            for (int[] entry : byStart) facts.stores.computeIfAbsent(entry[1], k -> new BitSet());
            int at = -1;
            for (int pc = 0; pc < code.length; pc++) {
                while (at + 1 < byStart.length && byStart[at + 1][0] <= pc) at++;
                if (at < 0) continue;
                int line = byStart[at][1];
                int op = code[pc] & 0xff;
                BitSet stored = facts.stores.get(line);
                if (op == 0xc4) return null;
                if ((op >= 0x4f && op <= 0x56) || op == 0xb3 || op == 0xb5) facts.heapWrites.add(line);
                else if (op >= 0xb6 && op <= 0xba) {
                    if (!(pc + 2 < code.length && pool.readsOnly(op, ((code[pc + 1] & 0xff) << 8) | (code[pc + 2] & 0xff)))) facts.heapWrites.add(line);
                } else if (op >= 0x36 && op <= 0x3a && pc + 1 < code.length) stored.set(code[pc + 1] & 0xff);
                else if (op >= 0x3b && op <= 0x4e) stored.set((op - 0x3b) % 4);
                else if (op == 0x84 && pc + 1 < code.length) stored.set(code[pc + 1] & 0xff);
            }
            return facts;
        }

        /** Facts for every method of a class file, keyed by name and descriptor. */
        static Map<String, MethodFacts> parse(byte[] bytes) throws java.io.IOException {
            java.io.DataInputStream in = new java.io.DataInputStream(new java.io.ByteArrayInputStream(bytes));
            if (in.readInt() != 0xCAFEBABE) throw new java.io.IOException("not a class file");
            in.readUnsignedShort();
            in.readUnsignedShort();
            int size = in.readUnsignedShort();
            Pool pool = new Pool(size);
            String[] text = pool.text;
            for (int i = 1; i < size; i++) {
                int tag = in.readUnsignedByte();
                pool.tag[i] = tag;
                switch (tag) {
                    case 1 -> text[i] = in.readUTF();
                    case 3, 4 -> in.skipNBytes(4);
                    case 9, 10, 11, 12, 17, 18 -> { pool.first[i] = in.readUnsignedShort(); pool.second[i] = in.readUnsignedShort(); }
                    case 5, 6 -> { in.skipNBytes(8); i++; }
                    case 7, 8, 16, 19, 20 -> pool.first[i] = in.readUnsignedShort();
                    case 15 -> in.skipNBytes(3);
                    default -> throw new java.io.IOException("unknown constant " + tag);
                }
            }
            in.skipNBytes(6);
            in.skipNBytes(2L * in.readUnsignedShort());
            int fields = in.readUnsignedShort();
            for (int f = 0; f < fields; f++) {
                in.skipNBytes(6);
                int attrs = in.readUnsignedShort();
                for (int a = 0; a < attrs; a++) { in.skipNBytes(2); in.skipNBytes(in.readInt() & 0xffffffffL); }
            }
            Map<String, MethodFacts> out = new HashMap<>();
            int methods = in.readUnsignedShort();
            for (int m = 0; m < methods; m++) {
                in.readUnsignedShort();
                String name = text[in.readUnsignedShort()];
                String descriptor = text[in.readUnsignedShort()];
                int attrs = in.readUnsignedShort();
                for (int a = 0; a < attrs; a++) {
                    String attr = text[in.readUnsignedShort()];
                    long length = in.readInt() & 0xffffffffL;
                    if (!"Code".equals(attr)) { in.skipNBytes(length); continue; }
                    in.skipNBytes(4);
                    int codeLength = in.readInt();
                    if (codeLength < 0 || codeLength > 65535) throw new java.io.IOException("a method body this long is not a class file javac wrote");
                    byte[] code = new byte[codeLength];
                    in.readFully(code);
                    in.skipNBytes(8L * in.readUnsignedShort());
                    int[][] lines = new int[0][];
                    List<Object[]> variables = new ArrayList<>();
                    int inner = in.readUnsignedShort();
                    for (int i = 0; i < inner; i++) {
                        String innerName = text[in.readUnsignedShort()];
                        long innerLength = in.readInt() & 0xffffffffL;
                        if ("LineNumberTable".equals(innerName)) {
                            lines = new int[in.readUnsignedShort()][];
                            for (int k = 0; k < lines.length; k++) lines[k] = new int[] {in.readUnsignedShort(), in.readUnsignedShort()};
                        } else if ("LocalVariableTable".equals(innerName)) {
                            int n = in.readUnsignedShort();
                            for (int k = 0; k < n; k++) {
                                int start = in.readUnsignedShort(), len = in.readUnsignedShort();
                                String varName = text[in.readUnsignedShort()], varDesc = text[in.readUnsignedShort()];
                                variables.add(new Object[] {varName, varDesc, start, len, in.readUnsignedShort()});
                            }
                        } else {
                            in.skipNBytes(innerLength);
                        }
                    }
                    MethodFacts facts = of(code, lines, variables, pool);
                    if (facts != null) out.put(name + descriptor, facts);
                }
            }
            return out;
        }
    }

    /** Facts for a method, or null when its class file cannot be read: then every stop reads everything. */
    private MethodFacts factsOf(Method method) {
        String owner = method.declaringType().name();
        Map<String, MethodFacts> known = classFacts.get(owner);
        if (known == null) {
            known = Map.of();
            for (String dir : classPath.split(java.io.File.pathSeparator)) {
                Path file = Path.of(dir, owner.replace('.', '/') + ".class");
                if (!Files.isRegularFile(file)) continue;
                try { known = MethodFacts.parse(Files.readAllBytes(file)); }
                catch (Throwable e) { known = Map.of(); }
                break;
            }
            classFacts.put(owner, known);
        }
        return known.get(method.name() + method.signature());
    }

    private static Thread pump(InputStream in, OutputStream out) {
        Thread t = new Thread(() -> {
            try (InputStream src = in) { src.transferTo(out); } catch (Exception ignored) {}
        }, "algoverse-java-pump");
        t.setDaemon(true);
        t.start();
        return t;
    }

    private static <T> List<T> reverse(List<T> xs) {
        List<T> out = new ArrayList<>(xs);
        java.util.Collections.reverse(out);
        return out;
    }

    private static String typName(Value v) {
        try { return v.type().name(); } catch (Exception e) { return "array"; }
    }

    /** One argument as a java @argument file spells it: quoted, with its escapes. */
    private static String argFileQuote(String s) {
        return "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n").replace("\r", "\\r")
            .replace("\t", "\\t").replace("\f", "\\f") + "\"";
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
