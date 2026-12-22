import { describeStatus, isActive } from '@/core/job';
import { jobManager } from '@/core/job-manager';
import { useJobs } from './hooks';

const STATUS_CLASS: Record<string, string> = {
  done: 'ok',
  failed: 'bad',
  paused: 'warn',
  review: 'warn',
  cancelled: 'muted',
  created: 'muted',
};

export function JobsList() {
  const jobs = useJobs();
  return (
    <div>
      <h1>Jobs</h1>
      {jobs.length === 0 ? (
        <div class="card">
          <p class="muted">No jobs yet. Start one from "New transfer".</p>
        </div>
      ) : (
        <div class="card">
          <table>
            <thead>
              <tr>
                <th>Job</th>
                <th>Status</th>
                <th>Progress</th>
                <th>Updated</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((j) => (
                <tr key={j.id}>
                  <td>
                    <a href={`#/jobs/${j.id}`}>{j.name}</a>
                  </td>
                  <td>
                    {jobManager.isInterrupted(j) ? (
                      <span class="badge warn">Interrupted</span>
                    ) : (
                      <span class={`badge ${STATUS_CLASS[j.status] ?? ''}`}>
                        {describeStatus(j.status)}
                      </span>
                    )}
                  </td>
                  <td class="small muted">
                    {j.progress.tracksRead} read · {j.progress.matched} matched ·{' '}
                    {j.progress.written} written
                  </td>
                  <td class="small muted">{new Date(j.updatedAt).toLocaleString()}</td>
                  <td class="row">
                    {jobManager.isResumable(j) &&
                    j.status !== 'review' &&
                    (!isActive(j.status) || jobManager.isInterrupted(j)) ? (
                      <button
                        class="small"
                        onClick={() => {
                          // The job page shows progress and any reason it cannot start.
                          location.hash = `#/jobs/${j.id}`;
                          jobManager.start(j.id).catch(() => {});
                        }}
                      >
                        {j.status === 'created' ? 'Start' : 'Resume'}
                      </button>
                    ) : null}
                    <button
                      class="small danger"
                      onClick={() => {
                        if (
                          confirm(
                            `Delete job "${j.name}"? Playlists already written stay on the service.`,
                          )
                        )
                          void jobManager.delete(j.id);
                      }}
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
