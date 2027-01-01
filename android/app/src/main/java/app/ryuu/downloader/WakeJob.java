package app.ryuu.downloader;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Build;

/** Goes on with waiting files once Gemini's limit is back, also when Ryuu is closed or the phone was restarted. */
public class WakeJob extends JobService {

    private static final int ID = 1;
    private static WakeJob live;
    private JobParameters parameters;

    /** One plan at a time; the newest replaces the one before, and 0 only forgets it. */
    static void plan(Context context, long at) {
        JobScheduler jobs = context.getSystemService(JobScheduler.class);
        // Planning again would stop the job that is running now; it plans the next one itself when it is done.
        synchronized (WakeJob.class) { if (live != null) { live.next = at; return; } }
        if (at <= 0) { jobs.cancel(ID); return; }
        long wait = Math.max(0, at - System.currentTimeMillis());
        JobInfo.Builder job = new JobInfo.Builder(ID, new ComponentName(context, WakeJob.class))
            .setMinimumLatency(wait)
            // Without a latest time Android may keep it back for hours, until the phone is charging.
            .setOverrideDeadline(wait + 10 * 60_000)
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPersisted(true);
        if (Build.VERSION.SDK_INT >= 33) job.setPriority(JobInfo.PRIORITY_HIGH);
        jobs.schedule(job.build());
    }

    private long next;

    /** Called when the page has nothing left to do for now. */
    static void done() {
        WakeJob job;
        synchronized (WakeJob.class) { job = live; live = null; }
        if (job == null) return;
        job.jobFinished(job.parameters, false);
        plan(job.getApplicationContext(), job.next);
    }

    @Override
    public boolean onStartJob(JobParameters parameters) {
        this.parameters = parameters;
        synchronized (WakeJob.class) { live = this; }
        RyuuPlugin.wake(getApplicationContext());
        return true;
    }

    /** Android wants the time back. What is left stays in line and is planned again. */
    @Override
    public boolean onStopJob(JobParameters parameters) {
        synchronized (WakeJob.class) { if (live == this) live = null; }
        Headless.stop();
        return true;
    }
}
