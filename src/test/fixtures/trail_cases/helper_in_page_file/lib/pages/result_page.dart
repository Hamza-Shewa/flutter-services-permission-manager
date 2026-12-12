import '../nav.dart';

class ResultPage extends StatelessWidget {
  const ResultPage({super.key});
  @override
  Widget build(BuildContext context) => Container();
}

// Declared next to the page it opens, called from other screens: each call site is an edge into /result.
void showResult(BuildContext context, {required bool ok}) {
  context.pushNavigation('/result', extra: ok);
}

// Declared next to the page it opens and called by nobody: kept, without a source.
void reopenResult(BuildContext context) => context.push('/result');
