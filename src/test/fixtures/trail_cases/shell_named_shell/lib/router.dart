import 'package:go_router/go_router.dart';
import 'pages.dart';
enum Tab { feed, search, profile, inbox, prefs;
  String get path => '/$name';
}
final router = GoRouter(routes: [
  GoRoute(path: '/start', builder: (c, s) => const StartPage()),
  StatefulShellRoute.indexedStack(
    builder: (c, s, shell) => MainShell(shell: shell),
    branches: [
      StatefulShellBranch(routes: [GoRoute(path: Tab.feed.path, builder: (c, s) => const FeedPage(), routes: [GoRoute(path: 'post', builder: (c, s) => const PostPage())])]),
      StatefulShellBranch(routes: [GoRoute(path: Tab.search.path, builder: (c, s) => const SearchPage())]),
      StatefulShellBranch(routes: [GoRoute(path: Tab.profile.path, builder: (c, s) => const ProfilePage())]),
    ],
  ),
  StatefulShellRoute.indexedStack(
    builder: (c, s, shell) => AdminShell(shell: shell),
    branches: [
      StatefulShellBranch(routes: [GoRoute(path: Tab.inbox.path, builder: (c, s) => const InboxPage())]),
      StatefulShellBranch(routes: [GoRoute(path: Tab.prefs.path, builder: (c, s) => const PrefsPage())]),
    ],
  ),
]);
